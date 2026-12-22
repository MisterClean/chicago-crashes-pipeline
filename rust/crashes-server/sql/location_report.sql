-- One spatial scan feeds the selected period, its baseline, and the weekly
-- context around it, so every section observes the same facts.
WITH pool AS MATERIALIZED (
    SELECT crash_record_id, crash_date, injuries_total, injuries_fatal,
        injuries_incapacitating, hit_and_run_i, crash_type, street_name,
        prim_contributory_cause, longitude, latitude, geometry,
        first_crash_type, street_no, street_direction,
        coalesce(injuries_fatal,0) AS k, coalesce(injuries_incapacitating,0) AS a,
        coalesce(injuries_non_incapacitating,0) AS b, coalesce(injuries_reported_not_evident,0) AS c,
        coalesce(__SELECTED__, FALSE) AS in_period,
        coalesce(__BASELINE__, FALSE) AS in_baseline
    FROM crashes
    WHERE geometry IS NOT NULL AND __SPATIAL__ AND ((__SELECTED__) OR (__CONTEXT__) OR (__BASELINE__))
), pool_people AS MATERIALIZED (
    SELECT p.crash_record_id, p.person_type, p.injury_classification, p.age, c.in_period, c.in_baseline,
        coalesce(p.person_type ILIKE '%PEDESTRIAN%', FALSE) AS walking,
        coalesce(__CYCLIST__, FALSE) AS biking,
        coalesce(p.injury_classification IN ('FATAL','INCAPACITATING INJURY'), FALSE) AS severe,
        coalesce(p.injury_classification IN
            ('FATAL','INCAPACITATING INJURY','NONINCAPACITATING INJURY','REPORTED, NOT EVIDENT'), FALSE) AS hurt
    FROM crash_people p JOIN pool c USING(crash_record_id)
), crash_modes AS MATERIALIZED (
    SELECT crash_record_id, bool_or(walking) AS walking, bool_or(biking) AS biking,
        count(*) FILTER (WHERE hurt AND (walking OR biking)) AS walk_bike_hurt,
        bool_or(hurt AND age BETWEEN 0 AND 17) AS child_hurt
    FROM pool_people GROUP BY 1
), scored AS MATERIALIZED (
    SELECT c.*, coalesce(m.walking,FALSE) AS walking, coalesce(m.biking,FALSE) AS biking,
        coalesce(m.walk_bike_hurt,0) AS walk_bike_hurt, coalesce(m.child_hurt,FALSE) AS child_hurt,
        CASE WHEN k+a+b+c=0 THEN 1 ELSE __WEIGHT_K__*k + __WEIGHT_A__*a + __WEIGHT_B__*b + __WEIGHT_C__*c END AS score
    FROM pool c LEFT JOIN crash_modes m USING(crash_record_id)
), selected AS MATERIALIZED (
    SELECT * FROM scored WHERE in_period
), people AS (
    SELECT * FROM pool_people WHERE in_period
), crash_stats AS (
    SELECT count(*) AS total_crashes,
        coalesce(sum(injuries_total),0)::BIGINT AS total_injuries,
        coalesce(sum(injuries_fatal),0)::BIGINT AS total_fatalities,
        coalesce(sum(injuries_incapacitating),0)::BIGINT AS incapacitating_injuries,
        count(*) FILTER (WHERE injuries_total>0) AS crashes_with_injuries,
        count(*) FILTER (WHERE injuries_fatal>0) AS crashes_with_fatalities,
        count(*) FILTER (WHERE hit_and_run_i='Y') AS hit_and_run_count
    FROM selected
), people_stats AS (
    SELECT count(*) FILTER (WHERE walking) AS pedestrians_involved,
        count(*) FILTER (WHERE biking) AS cyclists_involved,
        count(*) FILTER (WHERE injury_classification IS NULL OR injury_classification NOT IN (__KNOWN__)) AS unknown_injury_count,
        count(*) FILTER (WHERE hurt AND age>=0 AND age<18) AS children_injured
    FROM people
), pool_vehicles AS (
    SELECT c.in_period, c.in_baseline, coalesce(c.injuries_total,0)=0 AND coalesce(c.injuries_fatal,0)=0 AS pdo
    FROM crash_vehicles v JOIN pool c USING(crash_record_id) WHERE c.in_period OR c.in_baseline
), vehicle_stats AS (
    SELECT count(*) AS total_vehicles, count(*) FILTER (WHERE pdo) AS pdo_vehicles
    FROM pool_vehicles WHERE in_period
), injury_counts AS (
    SELECT injury_classification, count(*) AS count FROM people GROUP BY 1
), baseline_injury_counts AS (
    SELECT injury_classification, count(*) AS count FROM pool_people WHERE in_baseline GROUP BY 1
), windows AS (
    SELECT 'selected' AS name, * FROM scored WHERE in_period
    UNION ALL SELECT 'baseline', * FROM scored WHERE in_baseline
), window_crashes AS (
    SELECT name, count(*) AS crashes, sum(k)::BIGINT AS killed, sum(a)::BIGINT AS serious,
        sum(b)::BIGINT AS minor, sum(c)::BIGINT AS possible,
        count(*) FILTER (WHERE k+a>0) AS severe_crashes, count(*) FILTER (WHERE k+a+b+c>0) AS injury_crashes,
        count(*) FILTER (WHERE hit_and_run_i='Y') AS hit_and_run,
        count(*) FILTER (WHERE hit_and_run_i='Y' AND k+a+b+c>0) AS hit_and_run_injury,
        count(*) FILTER (WHERE walking OR biking) AS walk_bike_crashes, sum(score)::BIGINT AS score
    FROM windows GROUP BY 1
), window_people AS (
    SELECT w.name,
        count(*) FILTER (WHERE walking AND hurt) AS walking_hurt, count(*) FILTER (WHERE walking AND severe) AS walking_severe,
        count(*) FILTER (WHERE biking AND hurt) AS biking_hurt, count(*) FILTER (WHERE biking AND severe) AS biking_severe,
        count(*) FILTER (WHERE hurt AND age BETWEEN 0 AND 17) AS children_hurt,
        count(*) FILTER (WHERE severe AND age BETWEEN 0 AND 17) AS children_severe,
        count(*) FILTER (WHERE hurt AND age BETWEEN 65 AND 120) AS seniors_hurt,
        count(*) FILTER (WHERE severe AND age BETWEEN 65 AND 120) AS seniors_severe
    FROM pool_people p JOIN (VALUES ('selected'),('baseline')) w(name)
        ON (w.name='selected' AND p.in_period) OR (w.name='baseline' AND p.in_baseline) GROUP BY 1
), window_vehicles AS (
    SELECT count(*) FILTER (WHERE pdo) AS pdo_vehicles FROM pool_vehicles WHERE in_baseline
), summaries AS (
    SELECT c.*, p.* EXCLUDE (name) FROM window_crashes c LEFT JOIN window_people p USING(name)
), causes AS (
    SELECT coalesce(nullif(prim_contributory_cause,''),'UNKNOWN') AS cause, prim_contributory_cause AS source,
        count(*) AS crashes, coalesce(sum(injuries_total),0)::BIGINT AS injuries,
        coalesce(sum(injuries_fatal),0)::BIGINT AS fatalities,
        round(count(*)*100.0/greatest((SELECT total_crashes FROM crash_stats),1),1) AS percentage,
        sum(k+a)::BIGINT AS severe, sum(score)::BIGINT AS score
    FROM selected GROUP BY prim_contributory_cause
    ORDER BY crashes DESC, cause, prim_contributory_cause NULLS FIRST LIMIT 50
), crash_kinds AS (
    SELECT coalesce(nullif(first_crash_type,''),'UNKNOWN') AS kind, count(*) AS crashes,
        sum(k)::BIGINT AS killed, sum(a)::BIGINT AS serious, sum(b+c)::BIGINT AS other_injured, sum(score)::BIGINT AS score
    FROM selected GROUP BY 1
), monthly AS (
    SELECT strftime(crash_date,'%Y-%m') AS month, count(*) AS crashes,
        coalesce(sum(injuries_total),0)::BIGINT AS injuries,
        coalesce(sum(injuries_fatal),0)::BIGINT AS fatalities,
        sum(a)::BIGINT AS serious, sum(walk_bike_hurt)::BIGINT AS walk_bike_hurt, sum(score)::BIGINT AS score
    FROM selected GROUP BY 1 ORDER BY 1
), weekly AS (
    -- Seven-day blocks counted back from the report's last day: never a partial week.
    SELECT datediff('day',crash_date::DATE,DATE '__ANCHOR__')//7 AS weeks_back, count(*) AS crashes,
        coalesce(sum(injuries_total),0)::BIGINT AS injuries, sum(k)::BIGINT AS fatalities,
        sum(a)::BIGINT AS serious, sum(walk_bike_hurt)::BIGINT AS walk_bike_hurt, sum(score)::BIGINT AS score
    FROM scored WHERE __CONTEXT__ GROUP BY 1
), weeks AS (
    SELECT n.weeks_back, coalesce(w.crashes,0) AS crashes, coalesce(w.injuries,0) AS injuries,
        coalesce(w.fatalities,0) AS fatalities, coalesce(w.serious,0) AS serious,
        coalesce(w.walk_bike_hurt,0) AS walk_bike_hurt, coalesce(w.score,0) AS score
    FROM range(__WEEKS__) n(weeks_back) LEFT JOIN weekly w USING(weeks_back)
), hourly AS (
    SELECT isodow(crash_date)-1 AS day, hour(crash_date) AS hour, count(*) AS crashes,
        count(*) FILTER (WHERE injuries_total>0) AS injury_crashes,
        count(*) FILTER (WHERE injuries_fatal>0 OR injuries_incapacitating>0) AS severe_crashes,
        count(*) FILTER (WHERE walking OR biking) AS walk_bike_crashes
    FROM selected GROUP BY 1,2
), heatmap AS (
    SELECT d.day, h.hour, coalesce(x.crashes,0) AS crashes,
        coalesce(x.injury_crashes,0) AS injury_crashes, coalesce(x.severe_crashes,0) AS severe_crashes,
        coalesce(x.walk_bike_crashes,0) AS walk_bike_crashes
    FROM range(7) d(day) CROSS JOIN range(24) h(hour)
    LEFT JOIN hourly x ON x.day=d.day AND x.hour=h.hour ORDER BY d.day,h.hour
), road_users AS (
    SELECT CASE WHEN walking THEN 'Pedestrian' WHEN biking THEN 'Cyclist'
        WHEN person_type='DRIVER' THEN 'Driver' WHEN person_type='PASSENGER' THEN 'Passenger'
        ELSE 'Other / unknown' END AS road_user,
        count(*) AS people, count(*) FILTER (WHERE injury_classification='FATAL') AS fatal,
        count(*) FILTER (WHERE injury_classification='INCAPACITATING INJURY') AS incapacitating,
        count(*) FILTER (WHERE injury_classification IN ('NONINCAPACITATING INJURY','REPORTED, NOT EVIDENT')) AS other_injury,
        count(*) FILTER (WHERE injury_classification='NO INDICATION OF INJURY') AS no_injury,
        count(*) FILTER (WHERE injury_classification IS NULL OR injury_classification NOT IN (__KNOWN__)) AS unknown
    FROM people GROUP BY 1 ORDER BY people DESC,road_user
), planar AS (
    -- Local meters from a fixed city origin, so the grid never moves between reports.
    SELECT crash_record_id, crash_date, k, a, b, c, score, walking OR biking AS walk_bike,
        coalesce(k+a>0,FALSE) AS severe, street_no,
        nullif(trim(concat_ws(' ',street_direction,street_name)),'') AS street,
        (ST_X(geometry)-(__ORIGIN_LNG__))*__METERS_LNG__ AS x, (ST_Y(geometry)-(__ORIGIN_LAT__))*__METERS_LAT__ AS y
    FROM selected
), axial AS (
    SELECT *, (sqrt(3)/3*x-y/3)/__HEX_EDGE__ AS fq, (2.0/3*y)/__HEX_EDGE__ AS fr FROM planar
), cube AS (
    SELECT *, round(fq) AS rq, round(fr) AS rr, round(-fq-fr) AS rs,
        abs(round(fq)-fq) AS dq, abs(round(fr)-fr) AS dr, abs(round(-fq-fr)+fq+fr) AS ds FROM axial
), hexed AS (
    SELECT *, (CASE WHEN dq>dr AND dq>ds THEN -rr-rs ELSE rq END)::INTEGER AS q,
        (CASE WHEN dq>dr AND dq>ds THEN rr WHEN dr>ds THEN -rq-rs ELSE rr END)::INTEGER AS r,
        floor(x/__SPOT__)::INTEGER AS gx, floor(y/__SPOT__)::INTEGER AS gy
    FROM cube
), hex_streets AS (
    SELECT q, r, list(street ORDER BY n DESC,street)[1:2] AS streets
    FROM (SELECT q, r, street, count(*) AS n FROM hexed WHERE street IS NOT NULL GROUP BY ALL) GROUP BY q,r
), hexes AS (
    SELECT q, r, count(*) AS crashes, sum(k)::BIGINT AS killed, sum(a)::BIGINT AS serious,
        sum(b+c)::BIGINT AS other_injured, count(*) FILTER (WHERE walk_bike) AS walk_bike,
        sum(score)::BIGINT AS score
    FROM hexed GROUP BY q,r
), fine AS MATERIALIZED (
    SELECT gx, gy, count(*) AS crashes, sum(k)::BIGINT AS killed, sum(a)::BIGINT AS serious,
        sum(b+c)::BIGINT AS other_injured, count(*) FILTER (WHERE walk_bike) AS walk_bike,
        sum(score)::BIGINT AS score, sum(x) AS sx, sum(y) AS sy
    FROM hexed GROUP BY gx,gy
), spots AS MATERIALIZED (
    -- A sliding 3x3 window keeps an intersection whole wherever grid lines fall.
    SELECT t.gx, t.gy, sum(f.crashes)::BIGINT AS crashes, sum(f.killed)::BIGINT AS killed,
        sum(f.serious)::BIGINT AS serious, sum(f.other_injured)::BIGINT AS other_injured,
        sum(f.walk_bike)::BIGINT AS walk_bike, sum(f.score)::BIGINT AS score,
        sum(f.sx)/sum(f.crashes) AS x, sum(f.sy)/sum(f.crashes) AS y
    FROM (SELECT gx+i.v AS nx, gy+j.v AS ny, gx, gy FROM fine, range(-1,2) i(v), range(-1,2) j(v)) t
    JOIN fine f ON f.gx=t.nx AND f.gy=t.ny
    GROUP BY t.gx,t.gy HAVING sum(f.crashes)>=2
    ORDER BY score DESC, crashes DESC, t.gx, t.gy LIMIT 300
), spot_streets AS (
    SELECT gx, gy, list(struct_pack(street := street, crashes := n, block := block) ORDER BY n DESC,street)[1:3] AS streets
    FROM (SELECT s.gx, s.gy, h.street, count(*) AS n, mode(try_cast(h.street_no AS INTEGER)//100*100) AS block
        FROM spots s JOIN hexed h ON h.gx BETWEEN s.gx-1 AND s.gx+1 AND h.gy BETWEEN s.gy-1 AND s.gy+1
        WHERE h.street IS NOT NULL GROUP BY ALL) GROUP BY gx,gy
), corridors AS (
    SELECT street, count(*) AS crashes, sum(k)::BIGINT AS killed, sum(a)::BIGINT AS serious,
        sum(b+c)::BIGINT AS other_injured, count(*) FILTER (WHERE walk_bike) AS walk_bike, sum(score)::BIGINT AS score
    FROM planar WHERE street IS NOT NULL GROUP BY 1 ORDER BY score DESC,crashes DESC,street LIMIT 12
), serious_crashes AS (
    SELECT crash_record_id, strftime(crash_date,'%Y-%m-%dT%H:%M:%S') AS crash_date, k AS killed, a AS serious,
        b+c AS other_injured, walking, biking, child_hurt, hit_and_run_i='Y' AS hit_and_run,
        first_crash_type, prim_contributory_cause AS cause, street_no,
        nullif(trim(concat_ws(' ',street_direction,street_name)),'') AS street,
        ST_X(geometry) AS longitude, ST_Y(geometry) AS latitude
    FROM selected WHERE k+a>0 ORDER BY selected.crash_date DESC,crash_record_id LIMIT 100
), map_points AS (
    SELECT crash_record_id, strftime(crash_date,'%Y-%m-%dT%H:%M:%S.%f') AS crash_date,
        injuries_total, injuries_fatal, injuries_incapacitating, hit_and_run_i,
        crash_type, street_name, prim_contributory_cause, ST_X(geometry) AS longitude, ST_Y(geometry) AS latitude,
        first_crash_type, walking, biking
    FROM selected ORDER BY crash_date DESC,crash_record_id LIMIT 5000
)
SELECT to_json(struct_pack(
    stats := (SELECT c FROM (SELECT * FROM crash_stats CROSS JOIN people_stats CROSS JOIN vehicle_stats) c),
    injury_counts := coalesce((SELECT list(i) FROM injury_counts i),[]),
    baseline_injury_counts := coalesce((SELECT list(i) FROM baseline_injury_counts i),[]),
    baseline_pdo_vehicles := (SELECT pdo_vehicles FROM window_vehicles),
    summaries := coalesce((SELECT list(s) FROM summaries s),[]),
    causes := coalesce((SELECT list(struct_pack(cause := c.cause, crashes := c.crashes, injuries := c.injuries, fatalities := c.fatalities, percentage := c.percentage, severe := c.severe, score := c.score) ORDER BY c.crashes DESC,c.cause,c.source NULLS FIRST) FROM causes c),[]),
    crash_kinds := coalesce((SELECT list(t ORDER BY t.score DESC,t.kind) FROM crash_kinds t),[]),
    monthly_trends := coalesce((SELECT list(m ORDER BY m.month) FROM monthly m),[]),
    weeks := coalesce((SELECT list(w ORDER BY w.weeks_back DESC) FROM weeks w),[]),
    hour_day_counts := (SELECT list(h ORDER BY h.day,h.hour) FROM heatmap h),
    road_user_severity := coalesce((SELECT list(r ORDER BY r.people DESC,r.road_user) FROM road_users r),[]),
    hexes := coalesce((SELECT list(struct_pack(q := h.q, r := h.r, crashes := h.crashes, killed := h.killed, serious := h.serious, other_injured := h.other_injured, walk_bike := h.walk_bike, score := h.score, streets := s.streets) ORDER BY h.q,h.r) FROM hexes h LEFT JOIN hex_streets s USING(q,r)),[]),
    spots := coalesce((SELECT list(struct_pack(gx := h.gx, gy := h.gy, x := h.x, y := h.y, crashes := h.crashes, killed := h.killed, serious := h.serious, other_injured := h.other_injured, walk_bike := h.walk_bike, score := h.score, streets := s.streets) ORDER BY h.score DESC,h.crashes DESC,h.gx,h.gy) FROM spots h LEFT JOIN spot_streets s USING(gx,gy)),[]),
    corridors := coalesce((SELECT list(c ORDER BY c.score DESC,c.crashes DESC,c.street) FROM corridors c),[]),
    serious_crashes := coalesce((SELECT list(s ORDER BY s.crash_date DESC,s.crash_record_id) FROM serious_crashes s),[]),
    map_points := coalesce((SELECT list(m ORDER BY m.crash_date DESC,m.crash_record_id) FROM map_points m),[])
))::VARCHAR AS payload
