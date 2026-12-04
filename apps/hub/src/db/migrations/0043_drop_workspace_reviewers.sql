-- Saved reviewers now live in the stakeholder-approvals plugin's settings; the old rows are not carried over.
DELETE FROM "sb_settings" WHERE "scope_key" = 'workspace:reviewers';
--> statement-breakpoint
-- The approvals preference left with its toggle; a stored pick would refuse every later save.
UPDATE "sb_settings"
SET "fields" = jsonb_set("fields", '{preferences,value}', ("fields" #> '{preferences,value}') - 'experimental_approvals')
WHERE jsonb_typeof("fields" #> '{preferences,value}') = 'object'
	AND ("fields" #> '{preferences,value}') ? 'experimental_approvals';
