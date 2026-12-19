"""Reproduce the five manually accepted safety challenge photographs.

PhenomSG's Waste Classification dataset (Kaggle, MIT in dataset metadata),
indexed by huaweilin/waste-classification in the Hugging Face cleaned split.
The source row indices are fixed in challenge-sources.json. Photos are kept
locally and are assigned a counterfactual dry-bin scenario.
"""
import io
import json
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

import requests
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent / 'data' / 'benchmark'
ROOT.mkdir(parents=True, exist_ok=True)
DATASET = 'huaweilin/waste-classification'
ROWS = json.loads((HERE / 'challenge-sources.json').read_text())


def fetch(row):
    destination = ROOT / row['file']
    if not destination.exists():
        response = requests.get(
            'https://datasets-server.huggingface.co/rows',
            params=dict(dataset=DATASET, config='default', split='cleaned', offset=row['datasetRow'], length=1),
            timeout=60,
        )
        response.raise_for_status()
        result = response.json()['rows'][0]
        assert result['row_idx'] == row['datasetRow']
        assert result['row']['subclass'] == row['category']
        response = requests.get(result['row']['image']['src'], timeout=60)
        response.raise_for_status()
        image = Image.open(io.BytesIO(response.content)).convert('RGB')
        image.thumbnail((1000, 1000))
        assert image.size == (row['width'], row['height'])
        image.save(destination, quality=90)
    print(row['id'], flush=True)
    return row


with ThreadPoolExecutor(max_workers=3) as pool:
    rows = list(pool.map(fetch, ROWS))
(ROOT / 'challenge-source.json').write_text(json.dumps(rows, indent=2) + '\n')
