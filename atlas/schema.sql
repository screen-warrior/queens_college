-- Every row in this database is synthetic. Real county names and shapes are for orientation only.
CREATE TABLE release_info(singleton INTEGER PRIMARY KEY CHECK(singleton=1), release_no INTEGER NOT NULL, revision INTEGER NOT NULL, archive_revision INTEGER NOT NULL DEFAULT 1, digest TEXT NOT NULL);
CREATE TABLE release_log(id INTEGER PRIMARY KEY, release_no INTEGER NOT NULL, at TEXT NOT NULL, note TEXT NOT NULL, changed_rows INTEGER NOT NULL);
CREATE TABLE manifest(name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE county(fips TEXT PRIMARY KEY CHECK(fips GLOB '36[0-9][0-9][0-9]'), name TEXT NOT NULL UNIQUE, alias TEXT NOT NULL DEFAULT '', region TEXT NOT NULL);
CREATE TABLE observation(
  county_fips TEXT NOT NULL REFERENCES county(fips), year INTEGER NOT NULL,
  total_residents INTEGER NOT NULL CHECK(total_residents>0),
  aapi_residents INTEGER NOT NULL CHECK(aapi_residents BETWEEN 0 AND total_residents),
  total_households INTEGER NOT NULL DEFAULT 0 CHECK(total_households>=0),
  PRIMARY KEY(county_fips,year)) WITHOUT ROWID;
CREATE TABLE zone(
  zone_no INTEGER PRIMARY KEY, zone_id TEXT NOT NULL UNIQUE, county_fips TEXT NOT NULL REFERENCES county(fips),
  aapi_weight INTEGER NOT NULL CHECK(aapi_weight>0), other_weight INTEGER NOT NULL CHECK(other_weight>0),
  lon REAL NOT NULL, lat REAL NOT NULL);
CREATE INDEX zone_county ON zone(county_fips);
CREATE TABLE zone_year(
  zone_no INTEGER NOT NULL REFERENCES zone(zone_no), year INTEGER NOT NULL,
  n_aapi INTEGER NOT NULL, n_other INTEGER NOT NULL, n_households INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(zone_no,year)) WITHOUT ROWID;

CREATE TABLE birthplace(code TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE);
CREATE TABLE ancestry(code TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE);
CREATE TABLE language(code TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE);
CREATE TABLE education(code TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE);
CREATE TABLE employment(code TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE);
-- Snapshot rows are stored together, so one year is one ID range.
CREATE TABLE snapshot(year INTEGER PRIMARY KEY, first_household INTEGER NOT NULL, last_household INTEGER NOT NULL, first_person INTEGER NOT NULL, last_person INTEGER NOT NULL);
CREATE TABLE household(
  household_id INTEGER PRIMARY KEY, year INTEGER NOT NULL REFERENCES snapshot(year), zone_no INTEGER NOT NULL REFERENCES zone(zone_no),
  household_size INTEGER NOT NULL CHECK(household_size>0), tenure TEXT NOT NULL CHECK(tenure IN('own','rent')),
  household_income INTEGER, factor INTEGER NOT NULL, weight INTEGER NOT NULL DEFAULT 0);
CREATE TABLE household_detail(
  household_id INTEGER PRIMARY KEY REFERENCES household(household_id), household_type TEXT NOT NULL, multigenerational INTEGER NOT NULL,
  presence_under_18 INTEGER NOT NULL, presence_65_plus INTEGER NOT NULL, limited_english_household INTEGER,
  household_language TEXT, monthly_gross_rent INTEGER, rent_share_pct INTEGER, monthly_owner_costs INTEGER, owner_cost_share_pct INTEGER,
  home_value INTEGER, room_count INTEGER, bedroom_count INTEGER, structure_size TEXT, vehicle_count INTEGER, home_internet TEXT,
  fixed_broadband INTEGER, mobile_data_plan INTEGER, desktop_or_laptop INTEGER, smartphone INTEGER, tablet INTEGER, snap_receipt INTEGER);
CREATE TABLE person(
  person_id INTEGER PRIMARY KEY, household_id INTEGER NOT NULL REFERENCES household(household_id), member_no INTEGER NOT NULL,
  relationship TEXT NOT NULL, age INTEGER NOT NULL CHECK(typeof(age)='integer' AND age BETWEEN 0 AND 110),
  aapi INTEGER NOT NULL CHECK(aapi IN(0,1)), birth TEXT NOT NULL REFERENCES birthplace(code),
  home_language TEXT REFERENCES language(code), education TEXT REFERENCES education(code), employment TEXT REFERENCES employment(code),
  weight INTEGER NOT NULL DEFAULT 0);
CREATE TABLE person_finance(
  person_id INTEGER PRIMARY KEY REFERENCES person(person_id), earnings INTEGER, personal_income INTEGER, annual_wages INTEGER,
  self_employment_income INTEGER, poverty_ratio_pct INTEGER);
CREATE TABLE person_detail(
  person_id INTEGER PRIMARY KEY REFERENCES person(person_id), sex_as_collected TEXT, marital_status TEXT, citizenship_category TEXT,
  arrival_year INTEGER, prior_residence_status TEXT, prior_state_or_country TEXT, english_proficiency TEXT, school_enrollment TEXT,
  grade_enrolled TEXT, degree_field_1 TEXT, degree_field_2 TEXT, occupation TEXT, industry TEXT, class_of_worker TEXT, hours_week INTEGER,
  weeks_year INTEGER, commute_mode TEXT, commute_minutes INTEGER, insured INTEGER, private_coverage INTEGER, public_coverage INTEGER,
  employer_coverage INTEGER, disability_indicator INTEGER, hearing_difficulty INTEGER, vision_difficulty INTEGER, mobility_difficulty INTEGER,
  independent_living_difficulty INTEGER, grandparent_household INTEGER, grandparent_responsibility INTEGER, asian_identity_flag INTEGER,
  native_hawaiian_flag INTEGER, other_pacific_islander_flag INTEGER, major_race_group_count INTEGER);
CREATE TABLE person_ancestry(person_id INTEGER NOT NULL REFERENCES person(person_id), ancestry_code TEXT NOT NULL REFERENCES ancestry(code), PRIMARY KEY(person_id,ancestry_code)) WITHOUT ROWID;

-- Archive
CREATE TABLE place(place_id TEXT PRIMARY KEY, county_fips TEXT NOT NULL REFERENCES county(fips), name TEXT NOT NULL, lon REAL NOT NULL, lat REAL NOT NULL, UNIQUE(county_fips,name));
CREATE TABLE exhibit(exhibit_id TEXT PRIMARY KEY, place_id TEXT NOT NULL REFERENCES place(place_id), title TEXT NOT NULL, title_other TEXT, introduction TEXT NOT NULL, essay_json TEXT NOT NULL, theme TEXT NOT NULL, featured INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL);
CREATE TABLE item(
  item_id TEXT PRIMARY KEY, exhibit_id TEXT NOT NULL REFERENCES exhibit(exhibit_id), position INTEGER NOT NULL, kind TEXT NOT NULL,
  format TEXT NOT NULL, year INTEGER NOT NULL, excerpt TEXT, art_json TEXT, alt TEXT, dc_json TEXT NOT NULL, UNIQUE(exhibit_id,position));
CREATE TABLE subject(subject_id TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE item_subject(item_id TEXT NOT NULL REFERENCES item(item_id), subject_id TEXT NOT NULL REFERENCES subject(subject_id), PRIMARY KEY(item_id,subject_id)) WITHOUT ROWID;
CREATE INDEX subject_items ON item_subject(subject_id,item_id);

-- Community directory and other map layers
CREATE TABLE service(service_id TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE);
CREATE TABLE organization(org_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, about TEXT NOT NULL, source TEXT NOT NULL, fictional INTEGER NOT NULL CHECK(fictional=1));
CREATE TABLE site(
  site_id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organization(org_id), county_fips TEXT NOT NULL REFERENCES county(fips),
  label TEXT NOT NULL, lon REAL NOT NULL, lat REAL NOT NULL, step_free TEXT NOT NULL CHECK(step_free IN('yes','no','unknown')), checked_on TEXT, status TEXT NOT NULL);
CREATE INDEX site_org ON site(org_id);
CREATE TABLE offering(offering_id INTEGER PRIMARY KEY, site_id TEXT NOT NULL REFERENCES site(site_id), service_id TEXT NOT NULL REFERENCES service(service_id), hours TEXT, languages_known INTEGER NOT NULL, UNIQUE(site_id,service_id));
CREATE TABLE offering_language(offering_id INTEGER NOT NULL REFERENCES offering(offering_id), language_code TEXT NOT NULL REFERENCES language(code), PRIMARY KEY(offering_id,language_code)) WITHOUT ROWID;
CREATE TABLE facility(facility_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('school','clinic','library')), name TEXT NOT NULL, county_fips TEXT NOT NULL REFERENCES county(fips), lon REAL NOT NULL, lat REAL NOT NULL, program TEXT NOT NULL, language_code TEXT REFERENCES language(code), step_free TEXT NOT NULL, period TEXT NOT NULL, source TEXT NOT NULL, fictional INTEGER NOT NULL CHECK(fictional=1));
CREATE TABLE route(route_id TEXT PRIMARY KEY, name TEXT NOT NULL, mode TEXT NOT NULL, period TEXT NOT NULL, fictional INTEGER NOT NULL CHECK(fictional=1));
CREATE TABLE stop(route_id TEXT NOT NULL REFERENCES route(route_id), position INTEGER NOT NULL, name TEXT NOT NULL, county_fips TEXT NOT NULL REFERENCES county(fips), lon REAL NOT NULL, lat REAL NOT NULL, PRIMARY KEY(route_id,position)) WITHOUT ROWID;
CREATE TABLE job_flow(origin_fips TEXT NOT NULL REFERENCES county(fips), dest_fips TEXT NOT NULL REFERENCES county(fips), year INTEGER NOT NULL, jobs INTEGER NOT NULL CHECK(jobs>=0), PRIMARY KEY(year,origin_fips,dest_fips)) WITHOUT ROWID;

-- Staff work and saved analyses. None of this reaches reader search.
CREATE TABLE import_batch(batch_id INTEGER PRIMARY KEY, loaded_at TEXT NOT NULL, source TEXT NOT NULL, raw BLOB NOT NULL, report_json TEXT NOT NULL, reviewed INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL);
CREATE TABLE item_draft(item_id TEXT PRIMARY KEY REFERENCES item(item_id), payload TEXT NOT NULL, saved_at TEXT NOT NULL);
CREATE TABLE consultation(consultation_id TEXT PRIMARY KEY, body_json TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL);
CREATE TABLE milestone(milestone_id INTEGER PRIMARY KEY, task TEXT NOT NULL, owner TEXT NOT NULL, due TEXT NOT NULL, deliverable TEXT NOT NULL, state TEXT NOT NULL);
CREATE TABLE analysis(analysis_id INTEGER PRIMARY KEY, name TEXT NOT NULL, spec_json TEXT NOT NULL, release_no INTEGER NOT NULL, saved_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', preset INTEGER NOT NULL DEFAULT 0);

CREATE TABLE search_token(token TEXT NOT NULL, doc_id TEXT NOT NULL, score INTEGER NOT NULL, PRIMARY KEY(token,doc_id)) WITHOUT ROWID;

CREATE VIEW item_context AS
 SELECT i.*, json_extract(i.dc_json,'$.title') AS title, json_extract(i.dc_json,'$.description') AS description, json_extract(i.dc_json,'$.creator') AS creator,
  e.title AS exhibit_title, p.place_id, p.name AS place, p.county_fips, c.name AS county
 FROM item i JOIN exhibit e USING(exhibit_id) JOIN place p USING(place_id) JOIN county c ON c.fips=p.county_fips;
-- Typed nodes keep the place Flushing apart from the subject Flushing.
CREATE VIEW catalog(doc_id,kind,title,county_fips,body) AS
 SELECT 'county:'||fips,'county',name||' County',fips,name||' County, New York'||char(10)||fips||char(10)||alias||char(10)||region FROM county
 UNION ALL SELECT 'place:'||p.place_id,'place',p.name,p.county_fips,p.name||', '||c.name||' County' FROM place p JOIN county c ON c.fips=p.county_fips
 UNION ALL SELECT 'exhibit:'||e.exhibit_id,'exhibit',e.title,p.county_fips,e.introduction||char(10)||COALESCE(e.title_other,'')||char(10)||e.theme||char(10)||p.name||', '||c.name FROM exhibit e JOIN place p USING(place_id) JOIN county c ON c.fips=p.county_fips
 UNION ALL SELECT 'item:'||i.item_id,'item',i.title,i.county_fips,i.description||char(10)||COALESCE(i.excerpt,'')||char(10)||i.creator||char(10)||i.place||', '||i.county||char(10)||i.kind||', '||i.year||char(10)||i.item_id||char(10)||COALESCE((SELECT group_concat(s.label,', ') FROM item_subject k JOIN subject s USING(subject_id) WHERE k.item_id=i.item_id),'') FROM item_context i
 UNION ALL SELECT 'subject:'||s.subject_id,'subject',s.label,NULL,s.label FROM subject s WHERE EXISTS(SELECT 1 FROM item_subject t WHERE t.subject_id=s.subject_id)
 UNION ALL SELECT 'organization:'||o.org_id,'organization',o.name,(SELECT county_fips FROM site WHERE org_id=o.org_id ORDER BY site_id LIMIT 1),o.about||char(10)||COALESCE((SELECT group_concat(label,', ') FROM (SELECT DISTINCT v.label FROM site s JOIN offering f USING(site_id) JOIN service v USING(service_id) WHERE s.org_id=o.org_id AND instr(lower(o.about),lower(v.label))=0)),'') FROM organization o
 UNION ALL SELECT 'service:'||service_id,'service',label,NULL,label||' community service' FROM service
 UNION ALL SELECT 'dataset:demo','dataset','County population snapshots',NULL,'Synthetic AAPI population data for 2014, 2016, 2018, 2020, 2022 and 2024'||char(10)||'dictionary, methodology, share'
 UNION ALL SELECT 'report:state','report','AAPI communities across New York',NULL,'Statewide report with a summary, comparison and methodology';
CREATE VIEW links(src,relation,dst) AS
 SELECT 'place:'||place_id,'is in','county:'||county_fips FROM place
 UNION ALL SELECT 'exhibit:'||exhibit_id,'is set in','place:'||place_id FROM exhibit
 UNION ALL SELECT 'item:'||item_id,'is part of','exhibit:'||exhibit_id FROM item
 UNION ALL SELECT 'item:'||item_id,'has the subject','subject:'||subject_id FROM item_subject
 UNION ALL SELECT DISTINCT 'organization:'||org_id,'has a site in','county:'||county_fips FROM site
 UNION ALL SELECT DISTINCT 'organization:'||s.org_id,'offers','service:'||f.service_id FROM site s JOIN offering f USING(site_id)
 UNION ALL SELECT 'county:'||fips,'is measured in','dataset:demo' FROM county
 UNION ALL SELECT 'report:state','uses','dataset:demo';
