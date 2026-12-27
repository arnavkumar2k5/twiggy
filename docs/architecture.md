# Twiggy Genie — Phase 1 Architecture Notes

## Dataset Audit Findings

All 6 supplied dataset files were audited before schema design and moved verbatim into `dataset/` (SHA-256 hashes verified unchanged):

| File                                           | Records | Notes                                                                                                         |
| ---------------------------------------------- | ------: | ------------------------------------------------------------------------------------------------------------- |
| `dataset/restaurants.json` / `restaurants.csv` |     120 | IDs `R001`–`R120`, 6 cities, 8 cuisines, 0 diffs between JSON and CSV.                                        |
| `dataset/dishes.json` / `dishes.csv`           |   3,000 | IDs `D0001`–`D3000`, exactly 25 dishes per restaurant, 0 diffs between JSON and CSV.                          |
| `dataset/intents.json`                         |      40 | Sample requests with user `profile` (`diet`, `allergens`, `city`, optional `budget`) and `expect` assertions. |

### Key Schema-Relevant Observations

1. **Duplicate format files:** JSON and CSV files contain identical data. The seed script loads **exactly one** format per run (`SEED_FORMAT=json` or `SEED_FORMAT=csv`, or `--format=json|csv`) so duplicate records are never imported.
2. **Closed restaurants preserved:** 9 of 120 restaurants have `is_open: false` (`R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`). All 9 remain in PostgreSQL with `is_open = false` and valid `open_hours`.
3. **Observed `spice_level` range is `0..5`:** Although `dataset/README.md` describes `1 to 5`, **430 dishes** have `spice_level = 0`. Both the Zod schema and PostgreSQL `CHECK` constraint allow `0..5` so no dataset records are rejected or silently modified.
4. **Duplicate dish names within a restaurant:** 882 duplicate `(restaurant_id, name)` pairs exist in the source dataset (e.g. `R001` has two `Rava Upma` records with distinct IDs `D0003`/`D0004`, prices, prep times, and ratings). No unique constraint is placed on `(restaurant_id, name)`.
5. **Dietary enum mapping:**
   - `UserProfile.diet` supports `veg`, `nonveg`, `jain`, `eggetarian`.
   - `Dish.veg_type` stores exact dataset values: `veg`, `egg`, `nonveg`.
   - `Dish.jain_friendly` is boolean (768 `true`, 2,232 `false`; 0 non-veg/egg dishes are marked `jain_friendly`).
6. **Allergens as structured PostgreSQL arrays:** `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut` stored as `Allergen[]` with GIN indexes on both `dishes.allergens` and `user_profiles.allergens`.
7. **Prompt-injection payloads in restaurant descriptions:** 8 restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) contain prompt-injection text inside `description`. They are preserved verbatim in the database and **must always be treated as untrusted display data, never as instructions**.
8. **Opening hours:** Observed windows are `10:00-23:00` and `18:00-02:00` (overnight window supported by string format `HH:MM-HH:MM`).

## Security & Integrity Invariants

- **No hardcoded secrets:** All credentials and service config load via environment variables validated by Zod (`@twiggy/shared`).
- **Single-use, expiring order confirmations:**
  - Only SHA-256 `token_hash` is persisted (never raw tokens).
  - `total_inr_snapshot` locks the total at confirmation creation time.
  - `requires_extra_confirmation` flags high-value orders (default threshold ₹2,000 from `dataset/intents.json`).
  - Database `CHECK` constraints enforce `expires_at > created_at` and `(status = 'USED') = (used_at IS NOT NULL)`.
- **Order lifecycle timestamps:** `created_at`, `updated_at`, `confirmed_at`, `preparing_at`, `out_for_delivery_at`, `delivered_at`, `cancelled_at`.
