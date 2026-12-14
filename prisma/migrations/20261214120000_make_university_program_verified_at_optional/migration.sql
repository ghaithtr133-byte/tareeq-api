-- Permit programs without a recorded verification timestamp. Existing values remain unchanged.
ALTER TABLE "UniversityProgram" ALTER COLUMN "verifiedAt" DROP NOT NULL;
