# Importers

## Google Takeout Timeline — `timeline_import.py`

Export your data first: Google Takeout -> Location History -> export as JSON.

```bash
python3 importers/timeline_import.py takeout.json \
  --worker-url https://edgemem.<you>.workers.dev --token $MUSE_FULL_TOKEN
```

- Classic Location History (`locations` array) is clustered into stays: same
  ~200 m area for 10+ minutes counts as one stay.
- New Timeline format (`semanticSegments`) uses the `visit` segments directly.
- Coordinates are rounded to 2 decimals (~1 km) before sending. Precise GPS
  never leaves your machine, and the Worker would reject it anyway.
- `--dry-run` prints the payloads without sending anything.

## Generic spending CSV — `csv_import.py`

```bash
python3 importers/csv_import.py spending.csv \
  --worker-url https://edgemem.<you>.workers.dev --token $MUSE_FULL_TOKEN
```

CSV columns (case-insensitive, extras ignored):

| column | meaning |
| --- | --- |
| `date` | `YYYY-MM-DD` or ISO timestamp |
| `title` | what it was |
| `amount` | number, one currency per file |
| `category` | free text, mapped to a domain |
| `location` | district / neighborhood only |
| `summary` | optional note |

Category mapping: `--domain-map map.json` overrides the built-in keyword map
(`{"dining": ["restaurant", "cafe"]}`); unmatched rows go to `--domain`
(default `family`).
