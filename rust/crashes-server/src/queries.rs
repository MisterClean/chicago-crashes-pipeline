//! Dashboard and spatial read contracts over the complete DuckDB fact schema.
//!
//! Fact selection and aggregation stay in DuckDB. A report uses one statement
//! so every section observes the same database snapshot during daily publication.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use anyhow::{Context, Result, bail, ensure};
use chrono::{DateTime, Datelike, Duration, Months, NaiveDate, NaiveDateTime, Timelike, Utc};
use chrono_tz::America::Chicago;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::db::Database;

pub const MAP_LIMIT: usize = 5000;
const MAX_REPORT_MONTHS: usize = 1200;
pub const REPORT_RANGE_ERROR: &str = "Location reports support at most 1200 calendar months";
const CYCLIST: &str = "(person_type ILIKE '%BICYCLE%' OR person_type ILIKE '%CYCLIST%' OR person_type ILIKE '%PEDALCYCLIST%')";
const KNOWN: &str = "'FATAL','INCAPACITATING INJURY','NONINCAPACITATING INJURY','REPORTED, NOT EVIDENT','NO INDICATION OF INJURY'";
const MAP_COLUMNS: &str = "crash_record_id, strftime(crash_date,'%Y-%m-%dT%H:%M:%S.%f') AS crash_date, injuries_total, injuries_fatal, injuries_incapacitating, hit_and_run_i, crash_type, street_name, prim_contributory_cause, ST_X(geometry) AS longitude, ST_Y(geometry) AS latitude";
const COSTS: [(&str, i64, i64, &str); 5] = [
    ("FATAL", 1_606_644, 9_651_851, "Fatal (K)"),
    (
        "INCAPACITATING INJURY",
        172_179,
        917_345,
        "Incapacitating (A)",
    ),
    (
        "NONINCAPACITATING INJURY",
        44_490,
        180_107,
        "Non-incapacitating (B)",
    ),
    (
        "REPORTED, NOT EVIDENT",
        25_933,
        85_348,
        "Possible Injury (C)",
    ),
    ("NO INDICATION OF INJURY", 0, 0, "No Indication (O)"),
];
/// Severity points per person: the square root of each FHWA societal cost relative
/// to one property-damage-only vehicle. It keeps the FHWA order of harm while
/// stopping a single death from hiding a corner that injures people every month.
/// A crash with no reported injury scores one point.
pub const SEVERITY_WEIGHTS: [(&str, i64); 4] = [
    ("fatal", 33),
    ("serious", 10),
    ("minor", 5),
    ("possible", 3),
];
const PDO_ECONOMIC: i64 = 6269;
const PDO_QALY: i64 = 3927;
/// Fixed local projection for map bins; accurate to well under one bin citywide.
const GRID_ORIGIN: (f64, f64) = (-87.65, 41.85);
const GRID_METERS: (f64, f64) = (83_045.0, 111_082.0);
/// Hot spots sum a sliding window of three cells per side: about 300 by 300 feet.
const SPOT_CELL_METERS: f64 = 30.0;
const SPOT_LIMIT: usize = 12;
const HEX_EDGES: [f64; 5] = [50.0, 75.0, 110.0, 160.0, 240.0];
const MAX_WEEKLY_DAYS: i64 = 731;
const SUMMARY_FIELDS: [&str; 19] = [
    "crashes",
    "killed",
    "serious",
    "minor",
    "possible",
    "severe_crashes",
    "injury_crashes",
    "hit_and_run",
    "hit_and_run_injury",
    "walk_bike_crashes",
    "score",
    "walking_hurt",
    "walking_severe",
    "biking_hurt",
    "biking_severe",
    "children_hurt",
    "children_severe",
    "seniors_hurt",
    "seniors_severe",
];
pub const COMPARISON_RANGE_ERROR: &str =
    "Place comparisons require start_date and end_date at most 731 days apart";
const NATIVE: [(&str, &str, &str, &str); 5] = [
    ("wards", "ward", "Wards", "Ward"),
    (
        "community_areas",
        "area_numbe",
        "Community Areas",
        "Community Area",
    ),
    (
        "house_districts",
        "district",
        "IL House Districts",
        "House District",
    ),
    (
        "senate_districts",
        "district",
        "IL Senate Districts",
        "Senate District",
    ),
    ("police_beats", "beat_num", "Police Beats", "Police Beat"),
];

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct DateRange {
    pub start_date: Option<String>,
    pub end_date: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct LocationRequest {
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub radius_feet: Option<f64>,
    pub polygon: Option<Vec<[f64; 2]>>,
    pub place_type: Option<String>,
    pub place_id: Option<String>,
    /// Internal durable export geometry; public HTTP bodies must reject this field.
    pub resolved_area: Option<Value>,
}

impl LocationRequest {
    pub fn dates(&self) -> DateRange {
        DateRange {
            start_date: self.start_date.clone(),
            end_date: self.end_date.clone(),
        }
    }

    pub fn validate(&self) -> Result<()> {
        let radius = [
            self.latitude.is_some(),
            self.longitude.is_some(),
            self.radius_feet.is_some(),
        ];
        ensure!(
            !radius.iter().any(|x| *x) || radius.iter().all(|x| *x),
            "A radius requires latitude, longitude, and radius_feet"
        );
        ensure!(
            self.place_type.is_some() == self.place_id.is_some(),
            "A place requires place_type and place_id"
        );
        ensure!(
            usize::from(radius[0])
                + usize::from(self.place_type.is_some())
                + usize::from(self.polygon.is_some())
                == 1,
            "Choose exactly one radius, polygon, or stored place"
        );
        for value in [&self.place_type, &self.place_id].into_iter().flatten() {
            ensure!(
                value.len() <= 100,
                "Place identifiers must be at most 100 bytes"
            );
        }
        if let (Some(lat), Some(lng), Some(radius)) =
            (self.latitude, self.longitude, self.radius_feet)
        {
            ensure!(
                lat.is_finite()
                    && lng.is_finite()
                    && radius.is_finite()
                    && (-90.0..=90.0).contains(&lat)
                    && (-180.0..=180.0).contains(&lng)
                    && radius > 0.0
                    && radius <= 26400.0,
                "Radius requires valid coordinates and 0 < radius_feet <= 26400"
            );
        }
        if let Some(polygon) = &self.polygon {
            ensure!(
                (3..=10000).contains(&polygon.len()),
                "Polygon must have between 3 and 10000 vertices"
            );
            ensure!(
                polygon.iter().all(|[x, y]| x.is_finite()
                    && y.is_finite()
                    && (-180.0..=180.0).contains(x)
                    && (-90.0..=90.0).contains(y)),
                "Polygon coordinates must be finite longitude/latitude pairs"
            );
        }
        normalized_dates(&self.dates())?;
        Ok(())
    }

    /// Reject explicit ranges that would expand an unbounded monthly response.
    pub fn validate_report_dates(&self) -> Result<()> {
        if let (Some(first), Some(last)) = normalized_dates(&self.dates())? {
            report_month_count(first, last)?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug)]
pub struct Selection {
    pub sql: String,
    pub params: Vec<Value>,
    pub query_area: Value,
    /// The same positional parameters and spatial predicate apply to Vision Zero.
    pub spatial_sql: String,
    pub date_sql: String,
}

fn now_chicago() -> NaiveDateTime {
    Utc::now().with_timezone(&Chicago).naive_local()
}

/// Interpret offset timestamps in Chicago; naive timestamps are Chicago wall time.
pub fn wall_time(value: &str) -> Result<NaiveDateTime> {
    if let Ok(value) = DateTime::parse_from_rfc3339(value) {
        return calendar_time(value.with_timezone(&Chicago).naive_local());
    }
    for format in [
        "%Y-%m-%dT%H:%M:%S%.f",
        "%Y-%m-%d %H:%M:%S%.f",
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%d %H:%M",
    ] {
        if let Ok(value) = NaiveDateTime::parse_from_str(value, format) {
            return calendar_time(value);
        }
    }
    let date = NaiveDate::parse_from_str(value, "%Y-%m-%d").context("Invalid ISO date/time")?;
    calendar_time(date.and_hms_opt(0, 0, 0).context("Invalid date")?)
}

fn calendar_time(value: NaiveDateTime) -> Result<NaiveDateTime> {
    ensure!(
        (1..=9999).contains(&value.year()),
        "Date year must be between 0001 and 9999"
    );
    Ok(value)
}

fn normalized_dates(dates: &DateRange) -> Result<(Option<NaiveDateTime>, Option<NaiveDateTime>)> {
    let start = dates.start_date.as_deref().map(wall_time).transpose()?;
    let mut end = dates.end_date.as_deref().map(wall_time).transpose()?;
    if let Some(value) = end
        && value.time().num_seconds_from_midnight() == 0
        && value.nanosecond() == 0
    {
        end = value.date().and_hms_micro_opt(23, 59, 59, 999_999);
    }
    ensure!(
        !matches!((start,end), (Some(a),Some(b)) if a>b),
        "start_date must not be after end_date"
    );
    Ok((start, end))
}

fn bind(params: &mut Vec<Value>, value: impl Into<Value>) -> String {
    params.push(value.into());
    format!("${}", params.len())
}

pub fn date_predicate(dates: &DateRange) -> Result<(String, Vec<Value>)> {
    let (start, end) = normalized_dates(dates)?;
    let mut params = Vec::new();
    let mut sql = String::from("TRUE");
    for (op, value) in [(">=", start), ("<=", end)] {
        if let Some(value) = value {
            let parameter = bind(
                &mut params,
                value.format("%Y-%m-%d %H:%M:%S%.6f").to_string(),
            );
            sql.push_str(&format!(
                " AND crash_date {op} CAST({parameter} AS TIMESTAMP)"
            ));
        }
    }
    Ok((sql, params))
}

fn row(db: &Database, sql: &str, params: &[Value]) -> Result<Value> {
    db.query(sql, params)?
        .into_iter()
        .next()
        .context("Query returned no row")
}

fn parse_json(value: &Value) -> Result<Value> {
    match value {
        Value::String(s) => Ok(serde_json::from_str(s)?),
        Value::Null => Ok(json!({})),
        _ => Ok(value.clone()),
    }
}

pub fn dashboard_stats(db: &Database, dates: &DateRange) -> Result<Value> {
    let (predicate, params) = date_predicate(dates)?;
    // People use their own date here, including missing dates for all-history.
    row(
        db,
        &format!(
            "SELECT * FROM (SELECT count(*) AS total_crashes, coalesce(sum(injuries_total),0)::BIGINT AS total_injuries, coalesce(sum(injuries_fatal),0)::BIGINT AS total_fatalities, count(*) FILTER (WHERE hit_and_run_i='Y') AS hit_and_run_count FROM crashes WHERE {predicate}) CROSS JOIN (SELECT count(*) FILTER (WHERE person_type ILIKE '%PEDESTRIAN%') AS pedestrians_involved, count(*) FILTER (WHERE {CYCLIST}) AS cyclists_involved FROM crash_people WHERE {predicate})"
        ),
        &params,
    )
}

pub fn weekly_trends(db: &Database, dates: &DateRange, weeks: usize) -> Result<Value> {
    ensure!(
        (1..=104).contains(&weeks),
        "weeks must be between 1 and 104"
    );
    let mut dates = dates.clone();
    if dates.start_date.is_none() && dates.end_date.is_none() {
        dates.start_date = Some((now_chicago() - Duration::weeks(weeks as i64)).to_string());
    }
    let (predicate, params) = date_predicate(&dates)?;
    Ok(json!(db.query(&format!("SELECT strftime(date_trunc('week',crash_date),'%Y-%m-%d') AS week, count(*) AS crashes, coalesce(sum(injuries_total),0)::BIGINT AS injuries, coalesce(sum(injuries_fatal),0)::BIGINT AS fatalities FROM crashes WHERE crash_date IS NOT NULL AND {predicate} GROUP BY 1 ORDER BY 1"),&params)?))
}

fn map_features(rows: Vec<Value>) -> Value {
    json!({"type":"FeatureCollection","features":rows.into_iter().map(|r| {
        let date = r["crash_date"].as_str().map(|s| s.strip_suffix(".000000").unwrap_or(s));
        json!({"type":"Feature","geometry":{"type":"Point","coordinates":[r["longitude"],r["latitude"]]},"properties":{
            "crash_record_id":r["crash_record_id"],"crash_date":date,
            "injuries_total":r["injuries_total"].as_i64().unwrap_or(0),
            "injuries_fatal":r["injuries_fatal"].as_i64().unwrap_or(0),
            "injuries_incapacitating":r["injuries_incapacitating"].as_i64().unwrap_or(0),
            "hit_and_run_i":r["hit_and_run_i"]=="Y", "crash_type":r["crash_type"],
            "street_name":r["street_name"],"primary_contributory_cause":r["prim_contributory_cause"]}})
    }).collect::<Vec<_>>()})
}

pub fn crashes_geojson(db: &Database, dates: &DateRange, limit: usize) -> Result<Value> {
    ensure!(
        (1..=50000).contains(&limit),
        "limit must be between 1 and 50000"
    );
    let (predicate, params) = date_predicate(dates)?;
    Ok(map_features(db.query(&format!("SELECT {MAP_COLUMNS} FROM crashes WHERE geometry IS NOT NULL AND {predicate} ORDER BY crash_date DESC,crash_record_id LIMIT {limit}"),&params)?))
}

pub fn crashes_by_hour(db: &Database, dates: &DateRange) -> Result<Value> {
    let (predicate, params) = date_predicate(dates)?;
    Ok(json!(db.query(&format!("SELECT hour(crash_date) AS hour, count(*) AS crashes, coalesce(sum(injuries_total),0)::BIGINT AS injuries, coalesce(sum(injuries_fatal),0)::BIGINT AS fatalities FROM crashes WHERE crash_date IS NOT NULL AND {predicate} GROUP BY 1 ORDER BY 1"),&params)?))
}

pub fn crashes_by_cause(db: &Database, dates: &DateRange, limit: usize) -> Result<Value> {
    ensure!((1..=50).contains(&limit), "limit must be between 1 and 50");
    let (predicate, params) = date_predicate(dates)?;
    Ok(json!(db.query(&format!("SELECT prim_contributory_cause AS cause, count(*) AS crashes, coalesce(sum(injuries_total),0)::BIGINT AS injuries, coalesce(sum(injuries_fatal),0)::BIGINT AS fatalities FROM crashes WHERE prim_contributory_cause IS NOT NULL AND prim_contributory_cause!='' AND {predicate} GROUP BY 1 ORDER BY crashes DESC,cause LIMIT {limit}"),&params)?))
}

pub fn layers(db: &Database) -> Result<Value> {
    Ok(json!(
        db.query("SELECT * FROM spatial_layers ORDER BY id", &[])?
    ))
}

fn table_exists(db: &Database, name: &str) -> Result<bool> {
    Ok(row(db,"SELECT count(*) AS n FROM information_schema.tables WHERE table_schema='main' AND table_name=$1",&[json!(name)])?["n"].as_i64().unwrap_or(0)>0)
}

pub fn place_types(db: &Database) -> Result<Value> {
    let mut result = Vec::new();
    for (table, _, name, _) in NATIVE {
        if table_exists(db, table)? {
            let n = row(db, &format!("SELECT count(*) AS n FROM {table}"), &[])?["n"]
                .as_i64()
                .unwrap_or(0);
            if n > 0 {
                result.push(json!({"id":table,"name":name,"source":"native","feature_count":n}));
            }
        }
    }
    for layer in db.query(
        "SELECT * FROM spatial_layers WHERE is_active ORDER BY id",
        &[],
    )? {
        result.push(json!({"id":format!("layer:{}",layer["id"]),"name":layer["name"],"source":"uploaded","feature_count":layer["feature_count"]}));
    }
    Ok(json!(result))
}

fn layer(db: &Database, id: i64) -> Result<Value> {
    db.query(
        "SELECT * FROM spatial_layers WHERE id=$1 AND is_active",
        &[json!(id)],
    )?
    .into_iter()
    .next()
    .with_context(|| format!("Layer not found or inactive: {id}"))
}

fn layer_id(place_type: &str) -> Result<Option<i64>> {
    place_type
        .strip_prefix("layer:")
        .map(|v| v.parse::<i64>().context("Invalid layer ID"))
        .transpose()
}

fn value_label(value: &Value) -> String {
    match value {
        Value::String(value) => value.clone(),
        Value::Number(n) if n.is_i64() || n.is_u64() => n.to_string(),
        Value::Number(n) if n.as_f64().is_some_and(|v| v.fract() == 0.0) => {
            format!("{:.0}", n.as_f64().unwrap_or(0.0))
        }
        Value::Null => "None".to_owned(),
        Value::Bool(true) => "True".to_owned(),
        Value::Bool(false) => "False".to_owned(),
        _ => value.to_string(),
    }
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::String(s) => !s.is_empty(),
        Value::Number(n) => n.as_f64() != Some(0.0),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}

fn feature_name(properties: &Value, id: i64, label: Option<&str>) -> String {
    if let Some(value) = label.and_then(|key| properties.get(key)) {
        return value_label(value);
    }
    for key in [
        "name",
        "NAME",
        "Name",
        "title",
        "TITLE",
        "Title",
        "label",
        "LABEL",
        "Label",
        "display_name",
        "DISPLAY_NAME",
    ] {
        if let Some(value) = properties.get(key).filter(|v| truthy(v)) {
            return value_label(value);
        }
    }
    for (key, prefix) in [
        ("ward", "Ward"),
        ("district", "District"),
        ("dist_num", "District"),
        ("beat_num", "Beat"),
        ("community", ""),
        ("area_numbe", "Area"),
        ("objectid", "Feature"),
    ] {
        if let Some(value) = properties
            .get(key)
            .filter(|v| truthy(v))
            .or_else(|| properties.get(key.to_uppercase()).filter(|v| truthy(v)))
        {
            return format!("{prefix} {}", value_label(value)).trim().to_owned();
        }
    }
    format!("Feature {id}")
}

fn native(place_type: &str) -> Result<(&'static str, &'static str, &'static str, &'static str)> {
    NATIVE
        .into_iter()
        .find(|r| r.0 == place_type)
        .with_context(|| format!("Unknown place type: {place_type}"))
}

fn numeric_key(value: &str) -> Option<u128> {
    let digits: String = value
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().ok()
}

fn natural_cmp(a: &str, b: &str) -> Ordering {
    fn parts(value: &str) -> Vec<(bool, &str)> {
        let mut result = Vec::new();
        let mut start = 0;
        let mut digit = false;
        for (index, character) in value.char_indices() {
            let next = character.is_ascii_digit();
            if next != digit {
                result.push((digit, &value[start..index]));
                start = index;
                digit = next;
            }
        }
        result.push((digit, &value[start..]));
        if digit {
            result.push((false, ""));
        }
        result
    }
    let (a, b) = (a.to_lowercase(), b.to_lowercase());
    let (a, b) = (parts(&a), parts(&b));
    for ((digit_a, a), (digit_b, b)) in a.iter().zip(&b) {
        let order = digit_a.cmp(digit_b).then_with(|| {
            if *digit_a {
                let (a, b) = (a.trim_start_matches('0'), b.trim_start_matches('0'));
                a.len().cmp(&b.len()).then_with(|| a.cmp(b))
            } else {
                a.cmp(b)
            }
        });
        if order != Ordering::Equal {
            return order;
        }
    }
    a.len().cmp(&b.len())
}

pub fn places(db: &Database, place_type: &str) -> Result<Value> {
    if let Some(id) = layer_id(place_type)? {
        let layer = layer(db, id)?;
        let mut items = Vec::new();
        for feature in db.query(
            "SELECT id,properties FROM spatial_layer_features WHERE layer_id=$1 ORDER BY id",
            &[json!(id)],
        )? {
            let feature_id = feature["id"].as_i64().context("Invalid feature identity")?;
            let name = feature_name(
                &parse_json(&feature["properties"])?,
                feature_id,
                layer["label_field"].as_str(),
            );
            items.push(json!({"id":feature_id.to_string(),"name":name,"display_name":name}));
        }
        items.sort_by(|a, b| {
            let (a, b) = (
                a["name"].as_str().unwrap_or(""),
                b["name"].as_str().unwrap_or(""),
            );
            match layer["sort_type"].as_str() {
                Some("numeric") => numeric_key(a)
                    .unwrap_or(u128::MAX)
                    .cmp(&numeric_key(b).unwrap_or(u128::MAX))
                    .then_with(|| a.cmp(b)),
                Some("natural") => natural_cmp(a, b),
                _ => a.to_lowercase().cmp(&b.to_lowercase()),
            }
        });
        return Ok(json!(items));
    }
    let (table, key, _, prefix) = native(place_type)?;
    ensure!(table_exists(db, table)?, "Unknown place type: {place_type}");
    let item_prefix = match table {
        "house_districts" | "senate_districts" => "District",
        "police_beats" => "Beat",
        _ => prefix,
    };
    let mut items = Vec::new();
    for r in db.query(
        &format!("SELECT * EXCLUDE (geometry) FROM {table} ORDER BY {key}"),
        &[],
    )? {
        let id = value_label(&r[key]);
        let name = r
            .get("community")
            .filter(|v| truthy(v))
            .map(value_label)
            .unwrap_or_else(|| format!("{item_prefix} {id}"));
        let person = ["alderman", "rep_name", "senator_name"]
            .into_iter()
            .find_map(|k| r.get(k).filter(|v| truthy(v)));
        let display =
            person.map_or_else(|| name.clone(), |p| format!("{name} - {}", value_label(p)));
        items.push(json!({"id":id,"name":name,"display_name":display}));
    }
    Ok(json!(items))
}

pub fn place_geometry(db: &Database, place_type: &str, place_id: &str) -> Result<Value> {
    let (geometry, name) = if let Some(id) = layer_id(place_type)? {
        let layer = layer(db, id)?;
        let feature_id: i64 = place_id.parse().context("Invalid feature ID")?;
        let r=db.query("SELECT id,properties,ST_AsGeoJSON(geometry) AS geometry FROM spatial_layer_features WHERE layer_id=$1 AND id=$2",&[json!(id),json!(feature_id)])?.into_iter().next().context("Feature not found in layer")?;
        (
            parse_json(&r["geometry"])?,
            feature_name(
                &parse_json(&r["properties"])?,
                feature_id,
                layer["label_field"].as_str(),
            ),
        )
    } else {
        let (table, key, _, _) = native(place_type)?;
        ensure!(table_exists(db, table)?, "Unknown place type: {place_type}");
        let r = db
            .query(
                &format!(
                    "SELECT ST_AsGeoJSON(geometry) AS geometry FROM {table} WHERE {key}::VARCHAR=$1"
                ),
                &[json!(place_id)],
            )?
            .into_iter()
            .next()
            .context("Place not found")?;
        let items = places(db, place_type)?;
        let name = items
            .as_array()
            .and_then(|items| items.iter().find(|item| item["id"] == place_id))
            .and_then(|v| v["name"].as_str())
            .context("Place label not found")?
            .to_owned();
        (parse_json(&r["geometry"])?, name)
    };
    Ok(json!({"place_type":place_type,"place_id":place_id,"name":name,"geometry":geometry}))
}

pub fn layer_geojson(db: &Database, id: i64) -> Result<Value> {
    layer(db, id)?;
    let mut features = Vec::new();
    for r in db.query("SELECT id,properties,ST_AsGeoJSON(geometry) AS geometry FROM spatial_layer_features WHERE layer_id=$1 ORDER BY id",&[json!(id)])? {
        features.push(json!({"type":"Feature","id":r["id"],"properties":parse_json(&r["properties"])? ,"geometry":parse_json(&r["geometry"])?}));
    }
    Ok(json!({"type":"FeatureCollection","features":features}))
}

fn polygon_predicate(db: &Database, geometry: &Value, params: &mut Vec<Value>) -> Result<String> {
    ensure!(
        matches!(geometry["type"].as_str(), Some("Polygon" | "MultiPolygon")),
        "Selection geometry must be Polygon or MultiPolygon"
    );
    let encoded = serde_json::to_string(geometry)?;
    let check = row(
        db,
        "SELECT ST_IsValid(g) AS valid, ST_IsEmpty(g) AS empty, ST_XMin(g) AS min_lng, ST_YMin(g) AS min_lat, ST_XMax(g) AS max_lng, ST_YMax(g) AS max_lat FROM (SELECT ST_GeomFromGeoJSON($1) AS g)",
        &[json!(encoded)],
    )?;
    ensure!(
        check["valid"] == true && check["empty"] == false,
        "Selection geometry must be valid and nonempty"
    );
    let area = bind(params, encoded);
    let min_lng = bind(params, check["min_lng"].clone());
    let max_lng = bind(params, check["max_lng"].clone());
    let min_lat = bind(params, check["min_lat"].clone());
    let max_lat = bind(params, check["max_lat"].clone());
    Ok(format!(
        "longitude BETWEEN {min_lng} AND {max_lng} AND latitude BETWEEN {min_lat} AND {max_lat} AND ST_Contains(ST_GeomFromGeoJSON({area}),geometry)"
    ))
}

pub fn selected_crashes(db: &Database, request: &LocationRequest) -> Result<Selection> {
    request.validate()?;
    let (date_sql, mut params) = date_predicate(&request.dates())?;
    let (spatial_sql, query_area) = if let (Some(lat), Some(lng), Some(radius)) =
        (request.latitude, request.longitude, request.radius_feet)
    {
        ensure!(
            lat.is_finite()
                && lng.is_finite()
                && radius.is_finite()
                && (-90.0..=90.0).contains(&lat)
                && (-180.0..=180.0).contains(&lng)
                && radius > 0.0
                && radius <= 26400.0,
            "Radius requires valid coordinates and 0 < radius_feet <= 26400"
        );
        let meters = radius * 0.3048;
        let delta_lat = meters / 110000.0;
        let min_lat = (-90.0_f64).max(lat - delta_lat);
        let max_lat = 90.0_f64.min(lat + delta_lat);
        let delta_lng = meters
            / (110000.0
                * min_lat
                    .abs()
                    .max(max_lat.abs())
                    .to_radians()
                    .cos()
                    .max(0.000001));
        let a = bind(&mut params, min_lat);
        let b = bind(&mut params, max_lat);
        let x = bind(&mut params, lng);
        let y = bind(&mut params, lat);
        let r = bind(&mut params, meters);
        let mut predicate = format!(
            "latitude BETWEEN {a} AND {b} AND ST_Distance_Spheroid(geometry,ST_Point({x},{y}))<={r}"
        );
        if lng - delta_lng >= -180.0 && lng + delta_lng <= 180.0 {
            let a = bind(&mut params, lng - delta_lng);
            let b = bind(&mut params, lng + delta_lng);
            predicate.push_str(&format!(" AND longitude BETWEEN {a} AND {b}"));
        }
        // Freeze display geometry only. It must never replace inclusive geodesic selection.
        let area = if let Some(area) = &request.resolved_area {
            area.clone()
        } else {
            let projection =
                format!("+proj=aeqd +lat_0={lat} +lon_0={lng} +datum=WGS84 +units=m +no_defs");
            let r = row(
                db,
                "SELECT ST_AsGeoJSON(ST_Transform(ST_Buffer(ST_Transform(ST_Point($1,$2),'EPSG:4326',$3,always_xy := true),$4),$3,'EPSG:4326',always_xy := true)) AS geometry",
                &[json!(lng), json!(lat), json!(projection), json!(meters)],
            )?;
            json!({"type":"Feature","geometry":parse_json(&r["geometry"])? ,"properties":{"type":"radius","center":[lng,lat],"radius_feet":radius}})
        };
        (predicate, area)
    } else if let Some(area) = &request.resolved_area {
        let geometry = area.get("geometry").unwrap_or(area);
        let spatial = polygon_predicate(db, geometry, &mut params)?;
        let area = if area["type"] == "Feature" {
            area.clone()
        } else {
            json!({"type":"Feature","geometry":geometry,"properties":{"type":"place"}})
        };
        (spatial, area)
    } else if let (Some(kind), Some(id)) = (&request.place_type, &request.place_id) {
        let place = place_geometry(db, kind, id)?;
        let spatial = polygon_predicate(db, &place["geometry"], &mut params)?;
        let name = if let Some(layer) = layer_id(kind)? {
            let feature_id: i64 = id.parse().context("Invalid feature ID")?;
            let properties = parse_json(
                &row(
                    db,
                    "SELECT properties FROM spatial_layer_features WHERE layer_id=$1 AND id=$2",
                    &[json!(layer), json!(feature_id)],
                )?["properties"],
            )?;
            ["name", "NAME", "title", "TITLE"]
                .into_iter()
                .find_map(|k| properties.get(k).filter(|v| truthy(v)))
                .cloned()
                .unwrap_or_else(|| json!(format!("Feature {id}")))
        } else if kind != "community_areas" {
            json!(format!("{} {id}", native(kind)?.3))
        } else {
            place["name"].clone()
        };
        (
            spatial,
            json!({"type":"Feature","geometry":place["geometry"],"properties":{"type":"place","place_type":kind,"place_id":id,"name":name}}),
        )
    } else if let Some(polygon) = &request.polygon {
        ensure!(
            (3..=10000).contains(&polygon.len()),
            "Polygon must have between 3 and 10000 vertices"
        );
        ensure!(
            polygon.iter().all(|[x, y]| x.is_finite()
                && y.is_finite()
                && (-180.0..=180.0).contains(x)
                && (-90.0..=90.0).contains(y)),
            "Polygon coordinates must be finite longitude/latitude pairs"
        );
        let mut coordinates = polygon.clone();
        if coordinates.first() != coordinates.last() {
            coordinates.push(coordinates[0]);
        }
        let geometry = json!({"type":"Polygon","coordinates":[coordinates]});
        let spatial = polygon_predicate(db, &geometry, &mut params)?;
        (
            spatial,
            json!({"type":"Feature","geometry":geometry,"properties":{"type":"polygon"}}),
        )
    } else {
        bail!("Provide radius coordinates, polygon, or place_type/place_id")
    };
    Ok(Selection {
        sql: format!(
            "SELECT c.* FROM crashes c WHERE geometry IS NOT NULL AND {spatial_sql} AND {date_sql}"
        ),
        params,
        query_area,
        spatial_sql,
        date_sql,
    })
}

fn costs(counts: &[Value], pdo: i64) -> Value {
    let mut total_economic = pdo * PDO_ECONOMIC;
    let mut total_societal = pdo * (PDO_ECONOMIC + PDO_QALY);
    let injury_costs=COSTS.into_iter().map(|(class,economic,qaly,label)| {
        let n=counts.iter().find(|r|r["injury_classification"]==class).and_then(|r|r["count"].as_i64()).unwrap_or(0);
        total_economic+=n*economic; total_societal+=n*(economic+qaly);
        json!({"classification":class,"classification_label":label,"count":n,"unit_economic_cost":economic,"unit_qaly_cost":qaly,"subtotal_economic":n*economic,"subtotal_societal":n*(economic+qaly)})
    }).collect::<Vec<_>>();
    json!({"injury_costs":injury_costs,"vehicle_costs":{"count":pdo,"unit_economic_cost":PDO_ECONOMIC,"unit_qaly_cost":PDO_QALY,"subtotal_economic":pdo*PDO_ECONOMIC,"subtotal_societal":pdo*(PDO_ECONOMIC+PDO_QALY)},"total_economic":total_economic,"total_societal":total_societal})
}

fn report_month_count(first: NaiveDateTime, last: NaiveDateTime) -> Result<usize> {
    let months = i64::from(last.year() - first.year()) * 12 + i64::from(last.month0())
        - i64::from(first.month0())
        + 1;
    ensure!(
        (1..=MAX_REPORT_MONTHS as i64).contains(&months),
        REPORT_RANGE_ERROR
    );
    Ok(months as usize)
}

pub fn fill_report_months(rows: &[Value], dates: &DateRange, now: NaiveDateTime) -> Result<Value> {
    let (start, end) = normalized_dates(dates)?;
    let months = rows
        .iter()
        .filter_map(|row| row["month"].as_str().map(|m| (m, row)))
        .collect::<BTreeMap<_, _>>();
    let first = start.or(months
        .first_key_value()
        .map(|(m, _)| wall_time(&format!("{m}-01")))
        .transpose()?);
    let last = end.or(months
        .last_key_value()
        .map(|(m, _)| wall_time(&format!("{m}-01")))
        .transpose()?);
    let (Some(first), Some(last)) = (first, last) else {
        return Ok(json!([]));
    };
    if first > last {
        return Ok(json!([]));
    }
    let month_count = report_month_count(first, last)?;
    let mut cursor = first
        .date()
        .with_day(1)
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .context("Invalid month")?;
    let mut result = Vec::with_capacity(month_count);
    while cursor <= last {
        let following = (cursor + Duration::days(32))
            .date()
            .with_day(1)
            .and_then(|d| d.and_hms_opt(0, 0, 0))
            .context("Month exceeds supported range")?;
        let month = cursor.format("%Y-%m").to_string();
        let row = months.get(month.as_str());
        result.push(json!({"month":month,"partial":first>cursor || (end.is_some() && last<following-Duration::microseconds(1)) || now<following,"crashes":row.map_or(0,|r|r["crashes"].as_i64().unwrap_or(0)),"injuries":row.map_or(0,|r|r["injuries"].as_i64().unwrap_or(0)),"fatalities":row.map_or(0,|r|r["fatalities"].as_i64().unwrap_or(0))}));
        if let (Some(row), Some(object)) = (row, result.last_mut().and_then(Value::as_object_mut)) {
            for key in ["serious", "walk_bike_hurt", "score"] {
                if let Some(value) = row.get(key) {
                    object.insert(key.to_owned(), value.clone());
                }
            }
        }
        cursor = following;
    }
    Ok(json!(result))
}

pub fn location_report(db: &Database, request: &LocationRequest) -> Result<Value> {
    location_report_at(db, request, now_chicago())
}

struct Baseline {
    kind: &'static str,
    start: NaiveDate,
    end: NaiveDate,
}

struct ReportWindows {
    /// Last day of the newest seven-day block.
    anchor: NaiveDate,
    weeks: i64,
    baseline: Option<Baseline>,
}

/// Choose a like-for-like baseline and enough weekly history to judge it.
///
/// Up to 13 weeks compares the same weekdays 52 weeks earlier; up to a year
/// compares the same calendar dates; longer ranges compare the preceding period.
fn report_windows(dates: &DateRange, now: NaiveDateTime) -> Result<ReportWindows> {
    let (start, end) = normalized_dates(dates)?;
    let anchor = end.unwrap_or(now).min(now).date();
    let mut windows = ReportWindows {
        anchor,
        weeks: 0,
        baseline: None,
    };
    let Some(start) = start.map(|value| value.date()) else {
        return Ok(windows);
    };
    if start > anchor {
        return Ok(windows);
    }
    let days = (anchor - start).num_days() + 1;
    if days <= MAX_WEEKLY_DAYS && start.year() > 3 {
        windows.weeks = ((days + 6) / 7).max(52) + 52;
    }
    if end.is_some() {
        let last_year = |date: NaiveDate| date.checked_sub_months(Months::new(12));
        let (kind, from, to) = if days <= 91 {
            (
                "same_weeks_last_year",
                start - Duration::days(364),
                anchor - Duration::days(364),
            )
        } else if days <= 366 {
            (
                "same_dates_last_year",
                last_year(start).context("Invalid baseline date")?,
                last_year(anchor)
                    .context("Invalid baseline date")?
                    .min(start - Duration::days(1)),
            )
        } else {
            (
                "preceding_period",
                start - Duration::days(days),
                start - Duration::days(1),
            )
        };
        if from.year() >= 1 {
            windows.baseline = Some(Baseline {
                kind,
                start: from,
                end: to,
            });
        }
    }
    Ok(windows)
}

/// Dates here come from `chrono`, never from request text.
fn window_predicate(start: NaiveDate, end: NaiveDate) -> String {
    format!(
        "(crash_date >= TIMESTAMP '{start} 00:00:00' AND crash_date < TIMESTAMP '{} 00:00:00')",
        end + Duration::days(1)
    )
}

fn area_square_meters(db: &Database, area: &Value) -> Result<f64> {
    let geometry = area.get("geometry").unwrap_or(area);
    row(
        db,
        "SELECT ST_Area_Spheroid(ST_GeomFromGeoJSON($1)) AS area",
        &[json!(serde_json::to_string(geometry)?)],
    )?["area"]
        .as_f64()
        .context("Selection area is unavailable")
}

/// Smallest bin that keeps the grid near 1,500 cells, so bins stay close to one
/// intersection in a ward and remain legible across the whole city.
fn hex_edge(area: f64) -> f64 {
    HEX_EDGES
        .into_iter()
        .find(|edge| area / (1.5 * 3.0_f64.sqrt() * edge * edge) <= 1500.0)
        .unwrap_or(HEX_EDGES[HEX_EDGES.len() - 1])
}

fn lng_lat(x: f64, y: f64) -> (f64, f64) {
    let round = |value: f64| (value * 1e6).round() / 1e6;
    (
        round(GRID_ORIGIN.0 + x / GRID_METERS.0),
        round(GRID_ORIGIN.1 + y / GRID_METERS.1),
    )
}

fn hex_grid(cells: Vec<Value>, edge: f64) -> Value {
    let cells = cells
        .into_iter()
        .map(|mut cell| {
            let q = cell["q"].as_f64().unwrap_or(0.0);
            let r = cell["r"].as_f64().unwrap_or(0.0);
            let (lng, lat) = lng_lat(edge * 3.0_f64.sqrt() * (q + r / 2.0), edge * 1.5 * r);
            if let Some(object) = cell.as_object_mut() {
                object.remove("q");
                object.remove("r");
                object.insert("longitude".into(), json!(lng));
                object.insert("latitude".into(), json!(lat));
            }
            cell
        })
        .collect::<Vec<_>>();
    json!({"edge_feet":(edge / 0.3048).round(),"edge_longitude":edge / GRID_METERS.0,
        "edge_latitude":edge / GRID_METERS.1,"cells":cells})
}

/// Keep the highest-scoring windows whose cells do not overlap, so no crash is
/// counted in two ranked places.
fn distinct_spots(candidates: Vec<Value>) -> Value {
    let mut kept: Vec<(i64, i64, Value)> = Vec::new();
    for mut spot in candidates {
        let (gx, gy) = (
            spot["gx"].as_i64().unwrap_or(0),
            spot["gy"].as_i64().unwrap_or(0),
        );
        if kept
            .iter()
            .any(|(x, y, _)| (x - gx).abs() < 3 && (y - gy).abs() < 3)
        {
            continue;
        }
        let (lng, lat) = lng_lat(
            spot["x"].as_f64().unwrap_or(0.0),
            spot["y"].as_f64().unwrap_or(0.0),
        );
        if let Some(object) = spot.as_object_mut() {
            for key in ["gx", "gy", "x", "y"] {
                object.remove(key);
            }
            object.insert("longitude".into(), json!(lng));
            object.insert("latitude".into(), json!(lat));
        }
        kept.push((gx, gy, spot));
        if kept.len() == SPOT_LIMIT {
            break;
        }
    }
    json!(
        kept.into_iter()
            .map(|(_, _, spot)| spot)
            .collect::<Vec<_>>()
    )
}

/// A window with no crashes has no SQL row; report explicit zeros instead.
fn summary(rows: &[Value], name: &str, costs: &Value) -> Value {
    let found = rows.iter().find(|row| row["name"] == name);
    let mut result = SUMMARY_FIELDS
        .into_iter()
        .map(|key| {
            let value = found.and_then(|row| row[key].as_i64()).unwrap_or(0);
            (key.to_owned(), json!(value))
        })
        .collect::<serde_json::Map<_, _>>();
    result.insert("economic_cost".into(), costs["total_economic"].clone());
    result.insert("societal_cost".into(), costs["total_societal"].clone());
    Value::Object(result)
}

fn take_list(report: &mut Value, key: &str) -> Result<Vec<Value>> {
    match report
        .as_object_mut()
        .and_then(|object| object.remove(key))
        .with_context(|| format!("Missing report section: {key}"))?
    {
        Value::Array(rows) => Ok(rows),
        _ => bail!("Invalid report section: {key}"),
    }
}

pub fn location_report_at(
    db: &Database,
    request: &LocationRequest,
    now: NaiveDateTime,
) -> Result<Value> {
    request.validate_report_dates()?;
    let selection = selected_crashes(db, request)?;
    let windows = report_windows(&request.dates(), now)?;
    let area = area_square_meters(db, &selection.query_area)?;
    let edge = hex_edge(area);
    let baseline = windows
        .baseline
        .as_ref()
        .map_or_else(|| "FALSE".to_owned(), |b| window_predicate(b.start, b.end));
    let weekly = if windows.weeks > 0 {
        window_predicate(
            windows.anchor - Duration::days(7 * windows.weeks - 1),
            windows.anchor,
        )
    } else {
        "FALSE".to_owned()
    };
    let mut sql = include_str!("../sql/location_report.sql")
        .replace("__SPATIAL__", &selection.spatial_sql)
        .replace("__SELECTED__", &selection.date_sql)
        .replace("__BASELINE__", &baseline)
        .replace("__CONTEXT__", &weekly)
        .replace("__ANCHOR__", &windows.anchor.to_string())
        .replace("__WEEKS__", &windows.weeks.to_string())
        .replace("__HEX_EDGE__", &edge.to_string())
        .replace("__SPOT__", &SPOT_CELL_METERS.to_string())
        .replace("__ORIGIN_LNG__", &GRID_ORIGIN.0.to_string())
        .replace("__ORIGIN_LAT__", &GRID_ORIGIN.1.to_string())
        .replace("__METERS_LNG__", &GRID_METERS.0.to_string())
        .replace("__METERS_LAT__", &GRID_METERS.1.to_string())
        .replace("__CYCLIST__", CYCLIST)
        .replace("__KNOWN__", KNOWN);
    for ((_, weight), slot) in SEVERITY_WEIGHTS.into_iter().zip([
        "__WEIGHT_K__",
        "__WEIGHT_A__",
        "__WEIGHT_B__",
        "__WEIGHT_C__",
    ]) {
        sql = sql.replace(slot, &weight.to_string());
    }
    let mut report = parse_json(&row(db, &sql, &selection.params)?["payload"])?;
    let total = report["stats"]["total_crashes"]
        .as_i64()
        .unwrap_or(0)
        .max(1) as f64;
    if let Some(causes) = report["causes"].as_array_mut() {
        for cause in causes {
            let percentage = cause["crashes"].as_i64().unwrap_or(0) as f64 / total * 100.0;
            // Decimal formatting matches Python round's binary-float tie behavior.
            cause["percentage"] = json!(format!("{percentage:.1}").parse::<f64>()?);
        }
    }
    let counts = take_list(&mut report, "injury_counts")?;
    let baseline_counts = take_list(&mut report, "baseline_injury_counts")?;
    let summaries = take_list(&mut report, "summaries")?;
    let pdo = report["stats"]["pdo_vehicles"]
        .as_i64()
        .context("Missing vehicle count")?;
    let selected_costs = costs(&counts, pdo);
    let baseline_costs = costs(
        &baseline_counts,
        report["baseline_pdo_vehicles"].as_i64().unwrap_or(0),
    );
    report["summary"] = summary(&summaries, "selected", &selected_costs);
    report["baseline"] = windows.baseline.as_ref().map_or(Value::Null, |b| {
        json!({"kind":b.kind,"start_date":b.start.to_string(),"end_date":b.end.to_string(),
            "summary":summary(&summaries, "baseline", &baseline_costs)})
    });
    report["stats"]["estimated_economic_damages"] = selected_costs["total_economic"].clone();
    report["stats"]["estimated_societal_costs"] = selected_costs["total_societal"].clone();
    report["stats"]["cost_breakdown"] = selected_costs;
    if let Some(stats) = report["stats"].as_object_mut() {
        stats.remove("pdo_vehicles");
    }
    report["monthly_trends"] = fill_report_months(
        report["monthly_trends"]
            .as_array()
            .context("Missing months")?,
        &request.dates(),
        now,
    )?;
    let weeks = take_list(&mut report, "weeks")?;
    report["weekly_trends"] = json!(
        weeks
            .into_iter()
            .map(|mut week| {
                let back = week["weeks_back"].as_i64().unwrap_or(0);
                let end = windows.anchor - Duration::days(7 * back);
                if let Some(object) = week.as_object_mut() {
                    object.remove("weeks_back");
                    object.insert(
                        "start_date".into(),
                        json!((end - Duration::days(6)).to_string()),
                    );
                    object.insert("end_date".into(), json!(end.to_string()));
                }
                week
            })
            .collect::<Vec<_>>()
    );
    let hexes = take_list(&mut report, "hexes")?;
    report["hex_grid"] = hex_grid(hexes, edge);
    let spots = take_list(&mut report, "spots")?;
    report["hot_spots"] = distinct_spots(spots);
    let points = take_list(&mut report, "map_points")?;
    report["map_truncated"] =
        json!(report["stats"]["total_crashes"].as_u64().unwrap_or(0) > points.len() as u64);
    let details = points
        .iter()
        .map(|p| {
            json!([
                p["first_crash_type"],
                p["walking"] == true,
                p["biking"] == true
            ])
        })
        .collect::<Vec<_>>();
    report["crashes_geojson"] = map_features(points);
    if let Some(features) = report["crashes_geojson"]["features"].as_array_mut() {
        for (feature, detail) in features.iter_mut().zip(details) {
            feature["properties"]["first_crash_type"] = detail[0].clone();
            feature["properties"]["walking"] = detail[1].clone();
            feature["properties"]["biking"] = detail[2].clone();
        }
    }
    report["query_area_geojson"] = selection.query_area;
    report["area_square_miles"] = json!(area / 2_589_988.110_336);
    report["severity_weights"] = SEVERITY_WEIGHTS
        .into_iter()
        .map(|(name, weight)| (name.to_owned(), json!(weight)))
        .collect::<serde_json::Map<_, _>>()
        .into();
    report["map_limit"] = json!(MAP_LIMIT);
    if let Some(object) = report.as_object_mut() {
        object.remove("baseline_pdo_vehicles");
    }
    Ok(report)
}

/// The newest calendar day is usually still partial when a refresh runs, so
/// presets end on the last complete day.
pub fn coverage(db: &Database) -> Result<Value> {
    row(
        db,
        "SELECT min(crash_date)::DATE::VARCHAR AS first_date, max(crash_date)::DATE::VARCHAR AS last_date, (max(crash_date)::DATE - 1)::VARCHAR AS last_full_date FROM crashes",
        &[],
    )
}

/// Stored places as `(id, geometry)` rows, for either uploaded or native layers.
fn place_rows(db: &Database, place_type: &str) -> Result<(String, Vec<Value>)> {
    if let Some(id) = layer_id(place_type)? {
        layer(db, id)?;
        return Ok((
            "SELECT id::VARCHAR AS id, geometry FROM spatial_layer_features WHERE layer_id=$1"
                .to_owned(),
            vec![json!(id)],
        ));
    }
    let (table, key, _, _) = native(place_type)?;
    ensure!(table_exists(db, table)?, "Unknown place type: {place_type}");
    Ok((
        format!("SELECT {key}::VARCHAR AS id, geometry FROM {table}"),
        Vec::new(),
    ))
}

fn place_names(db: &Database, place_type: &str) -> Result<BTreeMap<String, String>> {
    Ok(places(db, place_type)?
        .as_array()
        .context("Invalid places")?
        .iter()
        .filter_map(|p| Some((p["id"].as_str()?.to_owned(), p["name"].as_str()?.to_owned())))
        .collect())
}

/// Lightweight boundaries for choosing a place on the map. Display only: report
/// membership always uses the stored geometry.
pub fn place_outlines(db: &Database, place_type: &str) -> Result<Value> {
    let (source, params) = place_rows(db, place_type)?;
    let names = place_names(db, place_type)?;
    let mut features = Vec::new();
    for r in db.query(
        &format!("SELECT id, ST_AsGeoJSON(ST_ReducePrecision(ST_SimplifyPreserveTopology(geometry,0.0001),0.00001)) AS geometry FROM ({source}) ORDER BY id"),
        &params,
    )? {
        let name = r["id"].as_str().and_then(|id| names.get(id));
        features.push(json!({"type":"Feature","geometry":parse_json(&r["geometry"])?,"properties":{"id":r["id"],"name":name}}));
    }
    Ok(json!({"type":"FeatureCollection","features":features}))
}

/// Totals for every place in one layer, to rank a place against its peers.
pub fn place_comparison(db: &Database, place_type: &str, dates: &DateRange) -> Result<Value> {
    validate_comparison_dates(dates)?;
    let (predicate, mut params) = date_predicate(dates)?;
    let (source, source_params) = place_rows(db, place_type)?;
    let mut source = source;
    if let Some(value) = source_params.into_iter().next() {
        let slot = bind(&mut params, value);
        source = source.replace("$1", &slot);
    }
    let [(_, k), (_, a), (_, b), (_, c)] = SEVERITY_WEIGHTS;
    let names = place_names(db, place_type)?;
    let rows = db.query(
        &format!(
            "WITH areas AS MATERIALIZED ({source}), hits AS (
                SELECT f.id, count(*) AS crashes, sum(c.k)::BIGINT AS killed, sum(c.a)::BIGINT AS serious,
                    sum(c.o)::BIGINT AS other_injured, sum(c.score)::BIGINT AS score
                FROM (SELECT geometry, coalesce(injuries_fatal,0) AS k, coalesce(injuries_incapacitating,0) AS a,
                    coalesce(injuries_non_incapacitating,0)+coalesce(injuries_reported_not_evident,0) AS o,
                    CASE WHEN coalesce(injuries_fatal,0)+coalesce(injuries_incapacitating,0)+coalesce(injuries_non_incapacitating,0)+coalesce(injuries_reported_not_evident,0)=0 THEN 1
                    ELSE {k}*coalesce(injuries_fatal,0)+{a}*coalesce(injuries_incapacitating,0)+{b}*coalesce(injuries_non_incapacitating,0)+{c}*coalesce(injuries_reported_not_evident,0) END AS score
                    FROM crashes WHERE geometry IS NOT NULL AND {predicate}) c
                JOIN areas f ON ST_Contains(f.geometry,c.geometry) GROUP BY f.id)
            SELECT p.id, ST_Area_Spheroid(p.geometry)/2589988.110336 AS area_square_miles,
                coalesce(h.crashes,0) AS crashes, coalesce(h.killed,0) AS killed, coalesce(h.serious,0) AS serious,
                coalesce(h.other_injured,0) AS other_injured, coalesce(h.score,0) AS score
            FROM areas p LEFT JOIN hits h USING(id) ORDER BY p.id"
        ),
        &params,
    )?;
    Ok(json!(
        rows.into_iter()
            .map(|mut r| {
                r["name"] = json!(r["id"].as_str().and_then(|id| names.get(id)));
                r
            })
            .collect::<Vec<_>>()
    ))
}

/// Ranking joins every crash to every boundary; keep that work bounded.
pub fn validate_comparison_dates(dates: &DateRange) -> Result<()> {
    let (Some(start), Some(end)) = normalized_dates(dates)? else {
        bail!(COMPARISON_RANGE_ERROR);
    };
    ensure!(
        (end.date() - start.date()).num_days() < MAX_WEEKLY_DAYS,
        COMPARISON_RANGE_ERROR
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_should_apply_chicago_offset_and_inclusive_midnight() {
        let dates = DateRange {
            start_date: Some("2024-02-01T05:00:00Z".into()),
            end_date: Some("2024-01-31".into()),
        };
        let (_, params) = date_predicate(&dates).unwrap();
        assert_eq!(
            params,
            vec![
                json!("2024-01-31 23:00:00.000000"),
                json!("2024-01-31 23:59:59.999999")
            ]
        );
    }

    #[test]
    fn dates_should_reject_reversed_window() {
        assert!(
            date_predicate(&DateRange {
                start_date: Some("2025-01-01".into()),
                end_date: Some("2024-01-01".into())
            })
            .is_err()
        );
    }

    #[test]
    fn dates_reject_years_outside_the_four_digit_calendar() {
        for value in ["0000-01-01", "-250000-01-01", "+250000-01-01"] {
            assert!(
                wall_time(value).is_err(),
                "accepted out-of-range year {value}"
            );
        }
        assert!(wall_time("0001-01-01").is_ok());
        assert!(wall_time("9999-12-31").is_ok());
    }

    #[test]
    fn monthly_report_expansion_is_bounded_even_for_empty_or_one_sided_ranges() {
        let now = wall_time("2026-01-01").unwrap();
        let limit = DateRange {
            start_date: Some("0001-01-01".into()),
            end_date: Some("0100-12-31".into()),
        };
        assert_eq!(
            fill_report_months(&[], &limit, now)
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            MAX_REPORT_MONTHS
        );
        for dates in [
            DateRange {
                start_date: Some("0001-01-01".into()),
                end_date: Some("9999-12-31".into()),
            },
            DateRange {
                start_date: Some("0001-01-01".into()),
                end_date: None,
            },
            DateRange {
                start_date: None,
                end_date: Some("9999-12-31".into()),
            },
        ] {
            let error = fill_report_months(&[json!({"month":"2024-01","crashes":1})], &dates, now)
                .unwrap_err();
            assert_eq!(error.to_string(), REPORT_RANGE_ERROR);
        }
    }

    #[test]
    fn one_sided_report_bounds_outside_matching_months_return_an_empty_series() {
        let rows = [json!({"month":"2024-01","crashes":1})];
        for dates in [
            DateRange {
                start_date: Some("2025-01-01".into()),
                end_date: None,
            },
            DateRange {
                start_date: None,
                end_date: Some("2023-12-31".into()),
            },
        ] {
            assert_eq!(
                fill_report_months(&rows, &dates, wall_time("2026-01-01").unwrap()).unwrap(),
                json!([])
            );
        }
    }

    #[test]
    fn selection_should_reject_ambiguous_modes() {
        assert!(
            LocationRequest {
                polygon: Some(vec![[0.0, 0.0]; 3]),
                place_type: Some("wards".into()),
                place_id: Some("1".into()),
                ..Default::default()
            }
            .validate()
            .is_err()
        );
    }

    #[test]
    fn months_should_fill_gaps_and_preserve_partial_flags() {
        let dates = DateRange {
            start_date: Some("2024-01-15".into()),
            end_date: Some("2024-03-15".into()),
        };
        let months = fill_report_months(
            &[json!({"month":"2024-01","crashes":1,"injuries":1,"fatalities":0})],
            &dates,
            wall_time("2025-01-01").unwrap(),
        )
        .unwrap();
        assert_eq!(
            months,
            json!([{"month":"2024-01","partial":true,"crashes":1,"injuries":1,"fatalities":0},{"month":"2024-02","partial":false,"crashes":0,"injuries":0,"fatalities":0},{"month":"2024-03","partial":true,"crashes":0,"injuries":0,"fatalities":0}])
        );
    }

    #[test]
    fn costs_should_count_people_once_and_only_pdo_vehicles() {
        let c = costs(
            &[json!({"injury_classification":"INCAPACITATING INJURY","count":1})],
            2,
        );
        assert_eq!(
            (c["total_economic"].as_i64(), c["total_societal"].as_i64()),
            (Some(184717), Some(1109916))
        );
    }

    #[test]
    fn natural_order_should_compare_digit_runs_without_overflow() {
        assert_eq!(natural_cmp("District 2", "District 10"), Ordering::Less);
        assert_eq!(natural_cmp("Ward 0002", "Ward 2"), Ordering::Equal);
    }
    fn fixture() -> Option<(Database, tempfile::TempDir)> {
        let library = crate::test_support::library();
        let directory = tempfile::tempdir().unwrap();
        let db = Database::open(
            &directory.path().join("fixture.duckdb"),
            &library,
            "256MB",
            2,
            &directory.path().join("spill"),
        )
        .unwrap();
        crate::test_support::load_spatial(&db);
        db.execute("SET geometry_always_xy=true", &[]).unwrap();
        for statement in include_str!("../sql/query_fixture.sql")
            .split(';')
            .filter(|s| !s.trim().is_empty())
        {
            db.execute(statement, &[]).unwrap();
        }
        Some((db, directory))
    }

    #[test]
    fn real_engine_should_preserve_parent_dates_costs_and_no_join_fanout() {
        let Some((db, _directory)) = fixture() else {
            return;
        };
        let dates = DateRange {
            start_date: Some("2024-01-01".into()),
            end_date: Some("2024-01-31".into()),
        };
        let city = dashboard_stats(&db, &dates).unwrap();
        assert_eq!(
            city,
            json!({"total_crashes":3,"total_injuries":1,"total_fatalities":0,"hit_and_run_count":1,"pedestrians_involved":0,"cyclists_involved":1})
        );
        let request = LocationRequest {
            place_type: Some("layer:4".into()),
            place_id: Some("259".into()),
            start_date: dates.start_date,
            end_date: dates.end_date,
            ..Default::default()
        };
        let report = location_report_at(&db, &request, wall_time("2025-01-01").unwrap()).unwrap();
        assert_eq!(report["stats"]["total_crashes"], 1);
        assert_eq!(report["stats"]["pedestrians_involved"], 1);
        assert_eq!(report["stats"]["cyclists_involved"], 0);
        assert_eq!(report["stats"]["children_injured"], 1);
        assert_eq!(report["stats"]["unknown_injury_count"], 1);
        assert_eq!(report["stats"]["total_vehicles"], 3);
        assert_eq!(report["stats"]["estimated_economic_damages"], 172179);
        assert_eq!(report["stats"]["estimated_societal_costs"], 1089524);
        assert_eq!(report["hour_day_counts"].as_array().unwrap().len(), 168);
        assert_eq!(report["hour_day_counts"][22]["severe_crashes"], 1);
    }

    #[test]
    fn real_engine_should_exclude_polygon_holes_and_edges_and_keep_uploaded_ids() {
        let Some((db, _directory)) = fixture() else {
            return;
        };
        let selection = selected_crashes(
            &db,
            &LocationRequest {
                place_type: Some("layer:4".into()),
                place_id: Some("259".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let rows = db
            .query(
                &format!("SELECT crash_record_id FROM ({}) ORDER BY 1", selection.sql),
                &selection.params,
            )
            .unwrap();
        assert_eq!(
            rows,
            vec![
                json!({"crash_record_id":"a"}),
                json!({"crash_record_id":"d"})
            ]
        );
        assert_eq!(
            places(&db, "layer:4")
                .unwrap()
                .as_array()
                .unwrap()
                .iter()
                .map(|p| p["id"].as_str().unwrap())
                .collect::<Vec<_>>(),
            vec!["261", "260", "259"]
        );
        assert_eq!(place_geometry(&db, "layer:4", "259").unwrap()["name"], "10");
    }

    #[test]
    fn real_engine_should_use_inclusive_spheroid_radius_even_with_frozen_display_polygon() {
        let Some((db, _directory)) = fixture() else {
            return;
        };
        let distance = row(
            &db,
            "SELECT ST_Distance_Spheroid(ST_Point(-87.65,41.75),ST_Point(-87.649,41.75)) AS meters",
            &[],
        )
        .unwrap()["meters"]
            .as_f64()
            .unwrap();
        let mut request = LocationRequest {
            latitude: Some(41.75),
            longitude: Some(-87.65),
            radius_feet: Some(distance / 0.3048),
            resolved_area: Some(
                json!({"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]},"properties":{"type":"radius"}}),
            ),
            ..Default::default()
        };
        let selection = selected_crashes(&db, &request).unwrap();
        let rows = db
            .query(
                &format!("SELECT crash_record_id FROM ({}) ORDER BY 1", selection.sql),
                &selection.params,
            )
            .unwrap();
        assert_eq!(rows.len(), 2);
        request.radius_feet = Some(distance / 0.3048 - 0.01);
        let selection = selected_crashes(&db, &request).unwrap();
        let rows = db
            .query(
                &format!("SELECT crash_record_id FROM ({})", selection.sql),
                &selection.params,
            )
            .unwrap();
        assert_eq!(rows, vec![json!({"crash_record_id":"a"})]);
    }

    #[test]
    fn real_engine_should_cap_only_map_points_and_gap_fill_months() {
        let Some((db, _directory)) = fixture() else {
            return;
        };
        db.execute("INSERT INTO crashes (crash_record_id,crash_date,latitude,longitude,geometry,injuries_total) SELECT 'large-' || i,'2024-04-01'::TIMESTAMP,41.75,-87.65,ST_Point(-87.65,41.75),1 FROM range(5001) t(i)",&[]).unwrap();
        let report = location_report_at(
            &db,
            &LocationRequest {
                place_type: Some("layer:4".into()),
                place_id: Some("259".into()),
                start_date: Some("2024-04-01".into()),
                end_date: Some("2024-06-30".into()),
                ..Default::default()
            },
            wall_time("2025-01-01").unwrap(),
        )
        .unwrap();
        assert_eq!(report["stats"]["total_crashes"], 5001);
        assert_eq!(
            report["crashes_geojson"]["features"]
                .as_array()
                .unwrap()
                .len(),
            5000
        );
        assert_eq!(report["map_truncated"], true);
        assert_eq!(
            report["hour_day_counts"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v["crashes"].as_i64().unwrap())
                .sum::<i64>(),
            5001
        );
        assert_eq!(report["monthly_trends"].as_array().unwrap().len(), 3);
        assert_eq!(report["monthly_trends"][1]["crashes"], 0);
    }
    fn dates(start: &str, end: &str) -> DateRange {
        DateRange {
            start_date: Some(start.into()),
            end_date: Some(end.into()),
        }
    }

    #[test]
    fn report_windows_compare_like_with_like() {
        let now = wall_time("2026-12-20T09:00:00").unwrap();
        let window = |start: &str, end: &str| {
            let w = report_windows(&dates(start, end), now).unwrap();
            let b = w.baseline.unwrap();
            (w.weeks, b.kind, b.start.to_string(), b.end.to_string())
        };
        // Weekdays line up for short periods: both start on a Sunday.
        assert_eq!(
            window("2026-12-13", "2026-12-19"),
            (
                104,
                "same_weeks_last_year",
                "2025-12-14".into(),
                "2025-12-20".into()
            )
        );
        assert_eq!(
            window("2025-12-20", "2026-12-19"),
            (
                105,
                "same_dates_last_year",
                "2024-12-20".into(),
                "2025-12-19".into()
            )
        );
        // A leap-day year must not overlap its own baseline.
        assert_eq!(
            window("2024-01-01", "2024-12-31"),
            (
                105,
                "same_dates_last_year",
                "2023-01-01".into(),
                "2023-12-31".into()
            )
        );
        let long = window("2023-01-01", "2024-12-31");
        assert_eq!(
            (long.1, long.2.as_str(), long.3.as_str()),
            ("preceding_period", "2020-12-31", "2022-12-31")
        );
        // Open-ended reports have no baseline and no weekly series.
        let open = report_windows(&DateRange::default(), now).unwrap();
        assert!(open.baseline.is_none());
        assert_eq!(open.weeks, 0);
    }

    #[test]
    fn overlapping_spots_keep_only_the_worst() {
        let spot =
            |gx: i64, gy: i64, score: i64| json!({"gx":gx,"gy":gy,"x":0.0,"y":0.0,"score":score});
        let kept = distinct_spots(vec![
            spot(0, 0, 9),
            spot(2, 2, 8),
            spot(3, 0, 7),
            spot(0, -3, 6),
        ]);
        let scores = kept
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["score"].as_i64().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(scores, vec![9, 7, 6]);
        assert_eq!(kept[0]["longitude"], json!(GRID_ORIGIN.0));
    }

    #[test]
    fn hexagons_grow_with_the_area() {
        assert_eq!(hex_edge(1_000.0), 50.0);
        assert_eq!(hex_edge(600_000_000.0), 240.0);
        assert_eq!(hex_edge(f64::MAX), 240.0);
    }

    #[test]
    fn severity_sections_agree_with_each_other_and_the_formula() {
        let Some((db, _directory)) = fixture() else {
            return;
        };
        // One crash each: a death with two lesser injuries, one possible injury, and no injury;
        // then one crash in the same week a year earlier.
        db.execute("INSERT INTO crashes (crash_record_id,crash_date,latitude,longitude,geometry,injuries_total,injuries_fatal,injuries_incapacitating,injuries_non_incapacitating,injuries_reported_not_evident,first_crash_type,street_no,street_direction,street_name,hit_and_run_i)
            SELECT id,happened::TIMESTAMP,41.75,-87.65,ST_Point(-87.65,41.75),k+a+b+c,k,a,b,c,'PEDESTRIAN','1234','N','CLARK ST',hr
            FROM (VALUES ('k','2025-06-10 08:00',1,1,1,0,'Y'),('c','2025-06-11 08:00',0,0,0,1,NULL),('o','2025-06-14 23:30',0,0,0,0,NULL),('old','2024-06-11 08:00',0,0,1,0,NULL)) t(id,happened,k,a,b,c,hr)",&[]).unwrap();
        db.execute("INSERT INTO crash_people VALUES ('k','k1','2025-06-10','PEDESTRIAN','FATAL',70),('k','k2','2025-06-10','BICYCLE','INCAPACITATING INJURY',10),('k','k3','2025-06-10','DRIVER','NONINCAPACITATING INJURY',40)",&[]).unwrap();
        let request = LocationRequest {
            place_type: Some("layer:4".into()),
            place_id: Some("259".into()),
            start_date: Some("2025-06-08".into()),
            end_date: Some("2025-06-14".into()),
            ..Default::default()
        };
        let report = location_report_at(&db, &request, wall_time("2025-12-01").unwrap()).unwrap();
        let score = 33 + 10 + 5 + 3 + 1;
        let now = &report["summary"];
        assert_eq!(now["score"], score);
        assert_eq!(now["crashes"], 3);
        assert_eq!(now["killed"], 1);
        assert_eq!(now["serious"], 1);
        assert_eq!(now["severe_crashes"], 1);
        assert_eq!(now["walking_hurt"], 1);
        assert_eq!(now["biking_severe"], 1);
        assert_eq!(now["children_severe"], 1);
        assert_eq!(now["seniors_hurt"], 1);
        assert_eq!(now["hit_and_run_injury"], 1);
        assert_eq!(report["baseline"]["start_date"], "2024-06-09");
        assert_eq!(report["baseline"]["summary"]["score"], 5);
        assert_eq!(report["baseline"]["summary"]["crashes"], 1);
        let sum = |rows: &Value| {
            rows.as_array()
                .unwrap()
                .iter()
                .map(|r| r["score"].as_i64().unwrap())
                .sum::<i64>()
        };
        assert_eq!(sum(&report["hex_grid"]["cells"]), score);
        assert_eq!(sum(&report["hot_spots"]), score);
        assert_eq!(sum(&report["corridors"]), score);
        assert_eq!(sum(&report["crash_kinds"]), score);
        assert_eq!(sum(&report["causes"]), score);
        assert_eq!(report["corridors"][0]["street"], "N CLARK ST");
        assert_eq!(report["hot_spots"][0]["streets"][0]["block"], 1200);
        let weeks = report["weekly_trends"].as_array().unwrap();
        assert_eq!(weeks.len(), 104);
        assert_eq!(weeks[103]["start_date"], "2025-06-08");
        assert_eq!(weeks[103]["end_date"], "2025-06-14");
        assert_eq!(weeks[103]["score"], score);
        assert_eq!(weeks[103]["walk_bike_hurt"], 2);
        assert_eq!(weeks[51]["score"], 5);
        let severe = report["serious_crashes"].as_array().unwrap();
        assert_eq!(severe.len(), 1);
        assert_eq!(severe[0]["child_hurt"], true);
        assert_eq!(severe[0]["hit_and_run"], true);
    }

    #[test]
    fn comparison_outlines_and_coverage_describe_every_place() {
        let Some((db, _directory)) = fixture() else {
            return;
        };
        let range = dates("2024-01-01", "2024-03-31");
        let rows = place_comparison(&db, "layer:4", &range).unwrap();
        let rows = rows.as_array().unwrap();
        assert_eq!(rows.len(), 3);
        // The same crashes a report on this place counts: "a" (serious) and "d" (no injury).
        assert_eq!(rows[0]["id"], "259");
        assert_eq!(rows[0]["name"], "10");
        assert_eq!(rows[0]["crashes"], 2);
        assert_eq!(rows[0]["serious"], 1);
        assert_eq!(rows[0]["score"], 11);
        assert!(rows[0]["area_square_miles"].as_f64().unwrap() > 100.0);
        assert!(place_comparison(&db, "layer:99", &range).is_err());

        let outlines = place_outlines(&db, "layer:4").unwrap();
        assert_eq!(outlines["features"].as_array().unwrap().len(), 3);
        assert_eq!(outlines["features"][0]["properties"]["id"], "259");
        assert_eq!(outlines["features"][0]["geometry"]["type"], "Polygon");

        assert_eq!(
            coverage(&db).unwrap(),
            json!({"first_date":"2024-01-15","last_date":"2024-03-02","last_full_date":"2024-03-01"})
        );
    }

    #[test]
    fn comparison_needs_two_dates_at_most_two_years_apart() {
        assert!(validate_comparison_dates(&dates("2024-01-01", "2025-12-31")).is_ok());
        assert!(validate_comparison_dates(&dates("2024-01-01", "2026-01-01")).is_err());
        assert!(
            validate_comparison_dates(&DateRange {
                start_date: Some("2024-01-01".into()),
                end_date: None
            })
            .is_err()
        );
    }

    #[test]
    fn uploaded_integer_labels_preserve_full_json_integer_precision() {
        assert_eq!(
            feature_name(
                &json!({"district":9_007_199_254_740_993_u64}),
                1,
                Some("district")
            ),
            "9007199254740993"
        );
    }
}
