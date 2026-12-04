DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "BillingSubscription"
    WHERE "status" IN (
      'CREATED',
      'AUTHENTICATED',
      'ACTIVE',
      'PENDING',
      'HALTED'
    )
    GROUP BY "workspaceId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot create active billing subscription index: duplicate workspace subscriptions exist.';
  END IF;
END $$;

CREATE UNIQUE INDEX "BillingSubscription_one_open_per_workspace_idx"
ON "BillingSubscription" ("workspaceId")
WHERE "status" IN (
  'CREATED',
  'AUTHENTICATED',
  'ACTIVE',
  'PENDING',
  'HALTED'
);
