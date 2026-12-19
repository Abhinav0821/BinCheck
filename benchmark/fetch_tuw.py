"""Fetch a fixed, stratified 30-image subset of the open TU Wien bin dataset.
The 5.1 GiB ZIP supports byte ranges, so only selected photos/masks are fetched.
Source: https://doi.org/10.48436/27k90-dvw73 (Wolling & Pal, 2024).
Images are resized for evaluation; original labels and masks remain attributable.
"""
import concurrent.futures
import io
import json
import pathlib
import random
import struct
import time
import zipfile
import zlib
import requests
from PIL import Image

URL = 'https://researchdata.tuwien.ac.at/records/27k90-dvw73/files/TUW_2024-SmartTrashCan_Organic_Waste_Dataset.zip?download=1'
SIZE = 5498289010
ROOT = pathlib.Path(__file__).resolve().parents[1] / 'data' / 'benchmark'
ROOT.mkdir(parents=True, exist_ok=True)

def fetch(start, end):
    for attempt in range(5):
        try:
            with requests.get(URL, headers={'Range': f'bytes={start}-{end}'}, timeout=90, stream=True) as response:
                if response.status_code == 429:
                    time.sleep(int(response.headers.get('retry-after', 30))); continue
                if response.status_code != 206:
                    raise RuntimeError(f'Range unsupported: {response.status_code}')
                data = response.content
                if len(data) != end-start+1:
                    raise RuntimeError('Incomplete range')
                return data
        except (requests.RequestException, RuntimeError):
            if attempt == 4: raise
            time.sleep(2 ** attempt)
    raise RuntimeError('Dataset rate limited')

class Remote(io.RawIOBase):
    def __init__(self): self.pos = 0
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos
    def seek(self, offset, whence=0):
        self.pos = offset if whence == 0 else self.pos+offset if whence == 1 else SIZE+offset
        return self.pos
    def read(self, n=-1):
        if n < 0: n = SIZE-self.pos
        if n <= 0: return b''
        data = fetch(self.pos, min(SIZE, self.pos+n)-1)
        self.pos += len(data)
        return data

with zipfile.ZipFile(Remote()) as archive:
    files = archive.infolist()
    index = {f.filename: f for f in files}
    ordered = sorted(files, key=lambda f:f.header_offset)
    ends = {a.filename: b.header_offset-1 for a,b in zip(ordered, ordered[1:])}
    labelmap = next(f for f in files if f.filename.endswith('labelmap.csv'))
    labels = archive.read(labelmap).decode()
    (ROOT/'labelmap.csv').write_text(labels)

rng = random.Random(20261218)
choices = []
for category, count in [('organic', 10), ('non-organic', 17), ('background', 3)]:
    pool = [i for i in files if f'/images/{category}/' in i.filename and i.filename.endswith('.png')]
    choices += [(category, i) for i in sorted(rng.sample(pool,count), key=lambda x:x.filename)]

def entry(info):
    raw = fetch(info.header_offset, ends.get(info.filename, info.header_offset+info.compress_size+512))
    fields = struct.unpack('<4s5H3I2H', raw[:30]); assert fields[0] == b'PK\x03\x04'
    start = 30+fields[-2]+fields[-1]
    payload = raw[start:start+info.compress_size]
    data = zlib.decompress(payload, -15) if info.compress_type == 8 else payload
    assert zlib.crc32(data) == info.CRC
    return data

def download(pair):
    n,(category, info) = pair
    identifier = f'tuw-{n:02d}'
    photo = ROOT/f'{identifier}.jpg'
    mask = ROOT/f'{identifier}-mask.png'
    if not photo.exists():
        image = Image.open(io.BytesIO(entry(info))).convert('RGB'); image.thumbnail((1000,1000)); image.save(photo,quality=90)
    if not mask.exists():
        annotation = index[info.filename.replace('/images/','/masks/')]
        image = Image.open(io.BytesIO(entry(annotation))).convert('RGB'); image.thumbnail((1000,1000), Image.Resampling.NEAREST); image.save(mask)
    with Image.open(photo) as image: width,height = image.size
    print(identifier, category, flush=True)
    return dict(id=identifier, file=photo.name, mask=mask.name, width=width,height=height, declared='wet', source='TU Wien SmartTrashCan', original=info.filename, category=category, expectedContaminated=category=='non-organic', imageUsable=category!='background')

with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    results = list(pool.map(download, enumerate(choices,1)))
(ROOT/'source-manifest.json').write_text(json.dumps(results,indent=2)+'\n')
print('Wrote',len(results),'real labeled examples to',ROOT)
