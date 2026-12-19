"""Reproduce the one manually reviewed, annotated battery challenge photo."""
import io
import json
from pathlib import Path

import requests
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent / 'data' / 'benchmark'
ROOT.mkdir(parents=True, exist_ok=True)
rows = json.loads((HERE / 'taco-source.json').read_text())
for row in rows:
    destination = ROOT / row['file']
    if not destination.exists():
        response = requests.get(row['original'], timeout=45)
        response.raise_for_status()
        image = Image.open(io.BytesIO(response.content)).convert('RGB')
        image.thumbnail((1000, 1000))
        assert image.size == (row['width'], row['height'])
        image.save(destination, quality=90)
(ROOT / 'taco-source.json').write_text(json.dumps(rows, indent=2) + '\n')
