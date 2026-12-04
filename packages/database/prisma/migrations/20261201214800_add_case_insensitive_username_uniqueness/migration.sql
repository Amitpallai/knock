CREATE UNIQUE INDEX "AuthUser_environmentId_username_lower_key"
ON "AuthUser" ("environmentId", LOWER("username"))
WHERE "username" IS NOT NULL;
