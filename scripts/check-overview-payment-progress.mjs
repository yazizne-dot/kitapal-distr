import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const files = {
  component: readFileSync(new URL('../src/app/app.component.ts', import.meta.url), 'utf8'),
  service: readFileSync(new URL('../src/app/core/services/distributor.service.ts', import.meta.url), 'utf8'),
  template: readFileSync(new URL('../src/app/app.component.html', import.meta.url), 'utf8'),
};

const amountBody = files.component.match(/goalPaidAmount\(distributor: Distributor\): number \{([^}]+)\}/)?.[1];
assert.ok(amountBody, 'Goal totals must include historical payments');
const goalPaidAmount = new Function('distributor', amountBody);
const context = { paymentsByDist: () => new Map([[1, 17_992_189], [2, 1_000]]) };
assert.equal(goalPaidAmount.call(context, { id: 1, historicalGoalPaid: 30_487_555 }), 48_479_744);
assert.equal(goalPaidAmount.call(context, { id: 2 }), 1_000);

const progressBody = files.component.match(/paymentProgress\(distributor: Distributor\): number \{([^}]+)\}/)?.[1];
assert.ok(progressBody);
const paymentProgress = new Function('distributor', progressBody);
const progressContext = { goalPaidAmount: () => 48_000_000 };
assert.equal(paymentProgress.call(progressContext, { target: 40_000_000 }), 1.2);
assert.equal(paymentProgress.call(progressContext, { target: 0 }), 0);

const barBody = files.component.match(/paymentProgressBarWidth\(distributor: Distributor\): number \{([^}]+)\}/)?.[1];
assert.ok(barBody);
const barWidth = new Function('distributor', barBody);
assert.equal(barWidth.call({ paymentProgress: () => 1.2 }, {}), 100);

const checks = [
  ['realization shows only registered payments', files.template, '<strong>{{ (paymentsByDist().get(selectedDetailDistributor()!.id) ?? 0) | kzt }}</strong>'],
  ['distributor card shows only registered payments', files.template, 'class="card-paid-amount">{{ (paymentsByDist().get(item.id) ?? 0) | kzt }}'],
  ['actual debt uses the selected financial period', files.template, "{{ detailFinancials() ? (detailFinancials()!.debt | kzt) : '—' }}"],
  ['target editor accepts historical payments', files.template, '[(ngModel)]="editHistoricalGoalPaid"'],
  ['target editor saves historical payments on the selected target', files.component, 'setTarget(distId, period, amount, historicalPaid)'],
  ['target write persists historical payments with the period', files.service, 'historical_paid: historicalPaid'],
  ['total paid only visible distributors', files.component, 'totalPaid = computed(() => this.visibleDistributors().reduce((sum, d) => sum + this.goalPaidAmount(d), 0));'],
  ['payment progress helper exists', files.component, 'paymentProgress(distributor: Distributor): number'],
  ['payment progress uses payments', files.component, 'const paid = this.goalPaidAmount(distributor);'],
  ['overview uses paid amount', files.template, '<strong>{{ totalPaid() | kzt }}</strong>'],
  ['overview labels goal payments', files.template, '<small>Мақсатқа есептелген төлемдер</small>'],
  ['overview uses paid percent', files.template, '<small>{{ totalPaid() / totalTarget() | percent }}</small>'],
  ['goal list uses payment progress label', files.template, '<b>{{ paymentProgress(item) | percent }}</b>'],
  ['goal list uses payment progress bar', files.template, '<i><em [style.width.%]="paymentProgressBarWidth(item)"></em></i>'],
];

const forbidden = [
  ['overview must not use achieved amount', files.template, '<strong>{{ totalAchieved() | kzt }}</strong>'],
  ['overview must not use achieved percent', files.template, '<small>{{ totalAchieved() / totalTarget() | percent }}</small>'],
  ['goal list must not use order progress label', files.template, '<b>{{ progress(item) | percent }}</b>'],
  ['goal list must not use order progress bar', files.template, '<i><em [style.width.%]="progress(item) * 100"></em></i>'],
  ['total paid must not include hidden distributors', files.component, 'totalPaid = computed(() => this.payments().reduce((sum, p) => sum + p.amount, 0));'],
];

const missing = checks.filter(([, content, marker]) => !content.includes(marker));
const presentForbidden = forbidden.filter(([, content, marker]) => content.includes(marker));

if (missing.length > 0 || presentForbidden.length > 0) {
  console.error('Overview payment progress markers failed:');
  for (const [label, , marker] of missing) {
    console.error(`- missing ${label}: ${marker}`);
  }
  for (const [label, , marker] of presentForbidden) {
    console.error(`- forbidden ${label}: ${marker}`);
  }
  process.exit(1);
}

console.log(`Overview payment progress markers present (${checks.length}/${checks.length})`);
