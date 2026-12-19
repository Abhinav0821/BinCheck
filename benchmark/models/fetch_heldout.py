"""Fetch a held-out TU Wien test set for the model comparison.

Source: TU Wien SmartTrashCan Organic Waste Dataset (Wolling & Pal, 2024),
https://doi.org/10.48436/27k90-dvw73. Labels are the dataset's own folders:
organic = clean wet bin, non-organic = contains non-organic items.

Held out from prompt development: no photo already used anywhere in BinCheck,
and no photo from a day used to tune the production prompt (benchmark tuw-*).
At most 2 photos per class per day, so serial near-duplicate frames don't
dominate. Only the selected photos are fetched, using byte ranges.
"""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import io, json, random, struct, time, zlib
from pathlib import Path
import requests
from PIL import Image

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
OUT = REPO / 'data' / 'heldout'
OUT.mkdir(parents=True, exist_ok=True)
URL = 'https://researchdata.tuwien.ac.at/records/27k90-dvw73/files/TUW_2024-SmartTrashCan_Organic_Waste_Dataset.zip?download=1'
PER_DAY = 2
TARGET = {'organic': 40, 'non-organic': 40}

def request_range(start, end):
    for attempt in range(4):
        try:
            with requests.get(URL, headers={'Range': f'bytes={start}-{end}'}, timeout=70, stream=True) as r:
                if r.status_code == 429:
                    time.sleep(int(r.headers.get('Retry-After', 30))); continue
                if r.status_code != 206: raise RuntimeError(f'HTTP {r.status_code}')
                data = r.content
                if len(data) != end - start + 1: raise RuntimeError('Truncated range')
                return data
        except (requests.RequestException, RuntimeError):
            if attempt == 3: raise
            time.sleep(2 ** attempt)
    raise RuntimeError('Source rate limited')

index = json.loads((REPO / 'data/finetune/archive-index.json').read_text())
split = json.loads((REPO / 'benchmark/finetune/split-manifest.json').read_text())
bench = json.loads((REPO / 'data/benchmark/manifest.json').read_text())
used = {requests.utils.unquote(r['original']) for r in split}
prompt_days = {r['date'] for r in split if r.get('source') == 'prior-development'}
rng = random.Random(20261219)
by_day = defaultdict(lambda: defaultdict(list))
for row in index:
    if row['category'] in TARGET and requests.utils.unquote(row['original']) not in used and row['date'] not in prompt_days:
        by_day[row['date']][row['category']].append(row)
pool = defaultdict(list)
for day in sorted(by_day):
    for cat, rows in by_day[day].items():
        pool[cat].extend(rng.sample(sorted(rows, key=lambda r: r['original']), min(PER_DAY, len(rows))))
chosen = []
for cat, n in TARGET.items():
    picks = rng.sample(pool[cat], min(n, len(pool[cat])))
    print(cat, 'available', len(pool[cat]), 'chosen', len(picks))
    chosen.extend(picks)
chosen.sort(key=lambda r: r['original'])
rows = [dict(r, id=f'heldout-{i:03d}', file=f'{i:03d}.jpg', declared='wet', expectedContaminated=r['category'] == 'non-organic') for i, r in enumerate(chosen, 1)]

def download(row):
    f = OUT / row['file']
    if f.exists(): return
    raw = request_range(row['start'], row['end'])
    fields = struct.unpack('<4s5H3I2H', raw[:30]); assert fields[0] == b'PK\x03\x04'
    off = 30 + fields[-2] + fields[-1]
    payload = raw[off:off + row['compress_size']]
    data = zlib.decompress(payload, -15) if row['compress_type'] == 8 else payload
    assert zlib.crc32(data) == row['crc']
    img = Image.open(io.BytesIO(data)).convert('RGB'); img.thumbnail((1000, 1000)); img.save(f, quality=90)

with ThreadPoolExecutor(6) as ex: list(ex.map(download, rows))
for r in rows:
    w, h = Image.open(OUT / r['file']).size; r['width'], r['height'] = w, h
(OUT / 'manifest.json').write_text(json.dumps(rows, indent=1) + '\n')
print('fetched', len(rows), 'days', len({r['date'] for r in rows}))
