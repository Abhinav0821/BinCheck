"""Fetch a day-disjoint TU Wien wet-bin transfer-learning experiment.

Original BinCheck benchmark dates are excluded completely. No images from the
same collection date appear in more than one split. The source is one household,
so this evaluates within-source generalization, not household-disjoint accuracy.
"""
from argparse import ArgumentParser
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import io
import json
from pathlib import Path
import random
import struct
import time
import zipfile
import zlib

from PIL import Image
import requests

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1] / 'data' / 'finetune'
ROOT.mkdir(parents=True, exist_ok=True)
URL = 'https://researchdata.tuwien.ac.at/records/27k90-dvw73/files/TUW_2024-SmartTrashCan_Organic_Waste_Dataset.zip?download=1'
SIZE = 5498289010
TARGETS = {'train': {'organic': 25, 'non-organic': 40}, 'validation': {'organic': 8, 'non-organic': 12}, 'test': {'organic': 10, 'non-organic': 14}}


def request_range(start, end):
    for attempt in range(4):
        try:
            with requests.get(URL, headers={'Range': f'bytes={start}-{end}'}, timeout=70, stream=True) as response:
                if response.status_code == 429:
                    time.sleep(int(response.headers.get('Retry-After', 30)))
                    continue
                if response.status_code != 206:
                    raise RuntimeError(f'Expected byte range, got HTTP {response.status_code}')
                data = response.content
                if len(data) != end - start + 1:
                    raise RuntimeError('Truncated range')
                return data
        except (requests.RequestException, RuntimeError):
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)
    raise RuntimeError('Source rate limited')


class RemoteArchive(io.RawIOBase):
    def __init__(self): self.position = 0
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.position
    def seek(self, offset, whence=0):
        self.position = offset if whence == 0 else self.position + offset if whence == 1 else SIZE + offset
        return self.position
    def read(self, length=-1):
        if length < 0: length = SIZE - self.position
        if length <= 0: return b''
        output = request_range(self.position, min(SIZE, self.position + length) - 1)
        self.position += len(output)
        return output


def load_index():
    index_path = ROOT / 'archive-index.json'
    if index_path.exists(): return json.loads(index_path.read_text())
    with zipfile.ZipFile(RemoteArchive()) as archive:
        entries = sorted(archive.infolist(), key=lambda entry: entry.header_offset)
        rows = []
        for entry, next_entry in zip(entries, entries[1:]):
            if '/images/' in entry.filename and entry.filename.endswith('.png'):
                rows.append(dict(original=entry.filename, category=entry.filename.split('/')[-2], date=entry.filename.split('/')[-1][:10], start=entry.header_offset, end=next_entry.header_offset - 1, compress_size=entry.compress_size, compress_type=entry.compress_type, crc=entry.CRC))
    index_path.write_text(json.dumps(rows, indent=2) + '\n')
    return rows


def partition(index):
    prior = json.loads((HERE.parent / 'manifest.json').read_text())
    excluded = {row['original'].split('/')[-1][:10] for row in prior if row['id'].startswith('tuw-')}
    rng = random.Random(20261219)
    groups = defaultdict(list)
    for row in index:
        if row['date'] not in excluded and row['category'] in ('organic', 'non-organic'):
            groups[row['date']].append(row)
    # Cap same-day frames per class so serial near-duplicates don't dominate.
    for day, group in sorted(groups.items()):
        sampled = []
        for category, cap in [('organic', 6), ('non-organic', 4)]:
            candidates = sorted((row for row in group if row['category'] == category), key=lambda row: row['original'])
            sampled.extend(rng.sample(candidates, min(cap, len(candidates))))
        groups[day] = sampled
    days = sorted(groups)
    selected = None
    for attempt in range(10000):
        shuffled = rng.sample(days, len(days))
        day_sets = {'train': shuffled[:32], 'validation': shuffled[32:45], 'test': shuffled[45:]}
        pool = {split: [row for day in chosen for row in groups[day]] for split, chosen in day_sets.items()}
        if all(Counter(row['category'] for row in pool[split])[category] >= amount for split, targets in TARGETS.items() for category, amount in targets.items()):
            selected = pool
            break
    if selected is None: raise RuntimeError('Unable to satisfy disjoint class quotas')
    rows = []
    for split, targets in TARGETS.items():
        chosen = []
        for category, amount in targets.items():
            candidates = [row for row in selected[split] if row['category'] == category]
            chosen.extend(rng.sample(candidates, amount))
        for n, row in enumerate(sorted(chosen, key=lambda r: r['original']), 1):
            rows.append(dict(row, id=f'{split}-{n:03d}', file=f'{split}/{n:03d}.jpg', split=split, label=int(row['category'] == 'non-organic')))
    assert all(set(r['date'] for r in rows if r['split'] == a).isdisjoint(r['date'] for r in rows if r['split'] == b) for a, b in [('train', 'validation'), ('train', 'test'), ('validation', 'test')])
    return rows


def download(row):
    filename = ROOT / row['file']
    filename.parent.mkdir(parents=True, exist_ok=True)
    if filename.exists(): return row
    if row.get("source") == "prior-development":
        raise FileNotFoundError(f"{filename}: run benchmark/fetch_tuw.py first to restore the original development photos")
    raw = request_range(row['start'], row['end'])
    fields = struct.unpack('<4s5H3I2H', raw[:30])
    assert fields[0] == b'PK\x03\x04'
    offset = 30 + fields[-2] + fields[-1]
    payload = raw[offset:offset + row['compress_size']]
    data = zlib.decompress(payload, -15) if row['compress_type'] == 8 else payload
    assert zlib.crc32(data) == row['crc']
    image = Image.open(io.BytesIO(data)).convert('RGB')
    image.thumbnail((1000, 1000))
    image.save(filename, quality=90)
    print(row['id'], row['category'], flush=True)
    return row


manifest = HERE / 'split-manifest.json'
rows = json.loads(manifest.read_text()) if manifest.exists() else partition(load_index())
if not manifest.exists(): manifest.write_text(json.dumps(rows, indent=2) + '\n')
print('Split counts:', Counter((row['split'], row['category']) for row in rows), flush=True)
parser = ArgumentParser()
parser.add_argument('--split', nargs='+', choices=TARGETS, default=list(TARGETS))
parser.add_argument('--workers', type=int, default=6)
args = parser.parse_args()
requested = [row for row in rows if row['split'] in args.split]
with ThreadPoolExecutor(max_workers=max(1,min(8,args.workers))) as executor:
    list(executor.map(download, requested))
print('Downloaded', len(requested), 'labeled photographs', flush=True)
