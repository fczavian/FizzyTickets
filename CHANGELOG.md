# Unreleased
* **Add test infrastructure**. Run npm test from the checkout.
* **Lock dependencies**. Use npm ci for reproducible installs.
* **Guard ticket deletion**. Deletion and reopening compete for the same closed record. Channel deletion retains the database record for statistics.
