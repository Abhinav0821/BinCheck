"""Train and compare a frozen-head and fine-tuned MobileNetV3-Small wet-bin classifier.

Selection uses validation AUROC only. The held-out collection-day test split is
used once after model and threshold selection, and is never used to train.
"""
from collections import Counter
import copy
import json
from pathlib import Path
import random
import sys
import time

import numpy as np
from PIL import Image
import torch
from torch import nn
from torch.utils.data import Dataset, DataLoader
from sklearn.metrics import average_precision_score, roc_auc_score, confusion_matrix, balanced_accuracy_score

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1] / 'data' / 'finetune'
if (ROOT / 'deps').exists():
    sys.path.insert(0, str(ROOT / 'deps'))
from torchvision import transforms
from torchvision.models import mobilenet_v3_small, MobileNet_V3_Small_Weights

SEED = 20261219
SIZE = 320
random.seed(SEED)
np.random.seed(SEED)
torch.manual_seed(SEED)
torch.set_num_threads(4)
torch.hub.set_dir(str(ROOT / 'torch-cache'))
DEVICE = torch.device('mps' if torch.backends.mps.is_available() else 'cpu')
ROWS = json.loads((HERE / 'split-manifest.json').read_text())
MEAN = [0.485, 0.456, 0.406]
STD = [0.229, 0.224, 0.225]
normalize = transforms.Normalize(MEAN, STD)
eval_transform = transforms.Compose([transforms.Resize((SIZE, SIZE)), transforms.ToTensor(), normalize])
train_transform = transforms.Compose([
    transforms.Resize((SIZE, SIZE)), transforms.RandomHorizontalFlip(),
    transforms.ColorJitter(brightness=0.15, contrast=0.15, saturation=0.1, hue=0.025),
    transforms.ToTensor(), normalize,
])


class Bins(Dataset):
    def __init__(self, split, transform):
        self.rows = [row for row in ROWS if row['split'] == split]
        self.transform = transform
    def __len__(self): return len(self.rows)
    def __getitem__(self, idx):
        row = self.rows[idx]
        with Image.open(ROOT / row['file']) as image:
            pixels = self.transform(image.convert('RGB'))
        return pixels, row['label'], row['id']


def predict(model, dataset):
    model.eval()
    labels, probabilities, ids = [], [], []
    with torch.inference_mode():
        for pixels, label, identifier in DataLoader(dataset, batch_size=8, shuffle=False):
            output = model(pixels.to(DEVICE)).softmax(1)[:, 1].cpu().numpy()
            probabilities.extend(output.tolist())
            labels.extend(label.tolist())
            ids.extend(identifier)
    return np.array(labels), np.array(probabilities), ids


def choose_threshold(labels, probabilities):
    # The extra verifier only escalates cases, so require at most one false
    # positive among the eight validation negatives (specificity >= 87.5%).
    best = None
    for threshold in sorted(set([0.0, 1.0, *probabilities.tolist()])):
        predicted = probabilities >= threshold
        tn, fp, fn, tp = confusion_matrix(labels, predicted, labels=[0, 1]).ravel()
        if fp > 1: continue
        candidate = (tp, -fp, threshold)
        if best is None or candidate > best:
            best = candidate
    return float(best[2])


def metrics(labels, probabilities, threshold):
    predicted = probabilities >= threshold
    tn, fp, fn, tp = confusion_matrix(labels, predicted, labels=[0, 1]).ravel()
    ratio = lambda n, d: float(n / d) if d else None
    return dict(n=len(labels), tp=int(tp), fp=int(fp), tn=int(tn), fn=int(fn),
                precision=ratio(tp, tp + fp), recall=ratio(tp, tp + fn),
                specificity=ratio(tn, tn + fp), balanced_accuracy=float(balanced_accuracy_score(labels, predicted)),
                auroc=float(roc_auc_score(labels, probabilities)), average_precision=float(average_precision_score(labels, probabilities)))


def train_stage(model, mode, epochs):
    for parameter in model.features.parameters(): parameter.requires_grad = False
    if mode == 'fine_tuned':
        for parameter in model.features[-3:].parameters(): parameter.requires_grad = True
    params = [{'params': model.classifier.parameters(), 'lr': 8e-4}]
    if mode == 'fine_tuned':
        params.append({'params': model.features[-3:].parameters(), 'lr': 1e-4})
    optimizer = torch.optim.AdamW(params, weight_decay=1e-3)
    counts = Counter(row['label'] for row in train_dataset.rows)
    weights = torch.tensor([len(train_dataset) / (2 * counts[0]), len(train_dataset) / (2 * counts[1])], device=DEVICE)
    criterion = nn.CrossEntropyLoss(weight=weights)
    best_auc = -1.0
    best_epoch = 0
    checkpoint = None
    generator = torch.Generator().manual_seed(SEED)
    start = time.perf_counter()
    for epoch in range(1, epochs + 1):
        model.train()
        model.features.eval()
        if mode == 'fine_tuned': model.features[-3:].train()
        loss_sum = 0.0
        for pixels, label, _ in DataLoader(train_dataset, batch_size=8, shuffle=True, generator=generator):
            pixels, label = pixels.to(DEVICE), label.to(DEVICE)
            optimizer.zero_grad(set_to_none=True)
            loss = criterion(model(pixels), label)
            loss.backward()
            optimizer.step()
            loss_sum += loss.item() * len(label)
        labels, probabilities, _ = predict(model, val_dataset)
        auc = roc_auc_score(labels, probabilities)
        print(f'{mode} epoch {epoch}: loss={loss_sum / len(train_dataset):.4f}, val AUROC={auc:.3f}', flush=True)
        if auc > best_auc:
            best_auc = auc
            best_epoch = epoch
            checkpoint = copy.deepcopy(model.state_dict())
    model.load_state_dict(checkpoint)
    model.eval()
    labels, probabilities, _ = predict(model, val_dataset)
    threshold = choose_threshold(labels, probabilities)
    return dict(mode=mode, best_epoch=best_epoch, threshold=threshold, validation=metrics(labels, probabilities, threshold), training_seconds=round(time.perf_counter()-start, 2)), copy.deepcopy(model.state_dict())


for row in ROWS:
    if not (ROOT / row['file']).is_file(): raise FileNotFoundError(row['file'])
print('Device:', DEVICE, 'split counts:', Counter(row['split'] for row in ROWS), flush=True)
train_dataset = Bins('train', train_transform)
val_dataset = Bins('validation', eval_transform)
test_dataset = Bins('test', eval_transform)
model = mobilenet_v3_small(weights=MobileNet_V3_Small_Weights.IMAGENET1K_V1)
model.classifier[-1] = nn.Linear(model.classifier[-1].in_features, 2)
model.to(DEVICE)

# Choose between frozen feature extraction and actual fine-tuning on validation.
frozen, frozen_weights = train_stage(model, 'frozen_head', epochs=12)
fine_tuned, tuned_weights = train_stage(model, 'fine_tuned', epochs=14)
chosen = max([frozen, fine_tuned], key=lambda result: (result['validation']['auroc'], result['validation']['balanced_accuracy']))
report = dict(model='MobileNetV3-Small ImageNet pretrained', seed=SEED, input_size=SIZE, device=str(DEVICE), source='TU Wien SmartTrashCan; distinct collection dates; selected prior development photos reused for train only', split_counts=dict(Counter(row['split'] for row in ROWS)), selection='Highest validation AUROC; threshold uses at most one validation false positive', selected=chosen['mode'], variants=[])

for result, weights in [(frozen, frozen_weights), (fine_tuned, tuned_weights)]:
    model.load_state_dict(weights)
    labels, probabilities, ids = predict(model, test_dataset)
    result['test'] = metrics(labels, probabilities, result['threshold'])
    report['variants'].append(result)
    if chosen['mode'] == result['mode']:
        torch.save({'state_dict': model.cpu().state_dict(), 'threshold': result['threshold'], 'size': SIZE}, ROOT / 'wet-verifier.pt')
        model.to(DEVICE)
        report['selected_predictions'] = [{'id': identifier, 'label': int(label), 'probability': float(probability), 'flag': bool(probability >= result['threshold'])} for identifier, label, probability in zip(ids, labels, probabilities)]

# Actual CPU inference latency with a warm model, excludes disk decode.
model.load_state_dict(frozen_weights if chosen['mode'] == 'frozen_head' else tuned_weights)
model.cpu().eval()
pixels, _, _ = test_dataset[0]
pixels = pixels.unsqueeze(0)
with torch.inference_mode():
    for _ in range(4): model(pixels)
    times = []
    for _ in range(20):
        start = time.perf_counter(); model(pixels); times.append((time.perf_counter()-start)*1000)
report['warm_cpu_median_ms'] = float(np.median(times))
report['warm_cpu_p95_ms'] = float(np.percentile(times, 95))
(ROOT / 'training-results.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({k:v for k,v in report.items() if k!='selected_predictions'}, indent=2), flush=True)
