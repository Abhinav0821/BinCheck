"""Sample candidate safety photos from huaweilin/waste-classification
(PhenomSG Waste Classification, MIT per dataset metadata). Candidates are
reviewed by eye before use; accepted ids go in safety-accepted.json."""
import io, json, random, sys
from pathlib import Path
import requests
from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / 'data' / 'safety'
OUT.mkdir(parents=True, exist_ok=True)
API = 'https://datasets-server.huggingface.co'
DS = dict(dataset='huaweilin/waste-classification', config='default', split='cleaned')
used = {r.get('datasetRow') for r in json.loads((HERE.parent / 'challenge-sources.json').read_text())} if (HERE.parent / 'challenge-sources.json').exists() else set()
rng = random.Random(20261219)
def get(url, **kw):
    for a in range(5):
        try:
            r = requests.get(url, timeout=90, **kw); r.raise_for_status(); return r
        except requests.RequestException:
            if a == 4: raise
            import time; time.sleep(3 * (a + 1))
rows = []
for sub, n in [('batteries', 10), ('diapers', 10), ('sanitary_napkin', 10), ('e-waste', 10), ('paints', 6), ('pesticides', 6)]:
    batch = get(f'{API}/filter', params=dict(DS, where=f"\"subclass\"='{sub}'", length=100)).json()['rows']
    for r in rng.sample(batch, min(n, len(batch))):
        idx = r['row_idx']
        if idx in used: continue
        img = Image.open(io.BytesIO(get(r['row']['image']['src']).content)).convert('RGB')
        img.thumbnail((1000, 1000))
        f = f'{sub}-{idx}.jpg'
        img.save(OUT / f, quality=90)
        rows.append(dict(id=f'safety-{sub}-{idx}', file=f, datasetRow=idx, subclass=sub, width=img.width, height=img.height))
        print(f, img.size, flush=True)
(OUT / 'candidates.json').write_text(json.dumps(rows, indent=1) + '\n')
print('candidates', len(rows))
