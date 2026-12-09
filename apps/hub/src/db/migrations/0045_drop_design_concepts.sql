-- The design concepts preference left Settings; a stored pick would refuse every later save.
UPDATE "sb_settings"
SET "fields" = jsonb_set("fields", '{preferences,value}', ("fields" #> '{preferences,value}') - 'design_concepts')
WHERE jsonb_typeof("fields" #> '{preferences,value}') = 'object'
	AND ("fields" #> '{preferences,value}') ? 'design_concepts';
