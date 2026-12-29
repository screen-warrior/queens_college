CREATE UNIQUE INDEX person_member ON person(household_id,member_no);
CREATE INDEX person_birth_age ON person(birth,age);
CREATE INDEX household_place ON household(year,zone_no);
CREATE INDEX finance_earnings ON person_finance(earnings);
CREATE INDEX ancestry_people ON person_ancestry(ancestry_code,person_id);
