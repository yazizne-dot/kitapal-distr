import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const source=readFileSync('src/app/app.component.ts','utf8');
const start=source.indexOf('  readonly detailFinancials = computed(');
assert.ok(start>=0,'Distributor detail must resolve financials from the selected monthly report');
const end=source.indexOf('  distributorDetailOrders = computed(',start);
const compiled=ts.transpileModule(`class Controller {${source.slice(start,end)}}`,{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
}).outputText;
const Controller=new Function('computed',compiled+';return Controller;')(fn=>fn);
const c=new Controller();
let month='all',rows=[],loading=false,error='';
c.detailActiveMonth=()=>month;
c.selectedDetailDistributor=()=>({id:1,debt:12500000,creditLimit:8000000});
c.debtCurrentMonth='2026-11';
c.detailMonthlyDebtService={rows:()=>rows,loading:()=>loading,error:()=>error,
  load:async m=>{assert.equal(m,'2026-10');rows=[{distributor_id:1,debt:13822450,credit_limit:8000000}];}};
c.detailActiveMonth.set=m=>month=m;
assert.equal(c.detailFinancials().debt,12500000);
await c.changeDetailMonth('2026-10');
assert.equal(c.detailFinancials().debt,13822450,'October must show October closing, not current debt');
rows=[{distributor_id:1,debt:12822450,credit_limit:8000000}];
assert.equal(c.detailFinancials().debt,12822450,'Updated late payment must update the selected month');
loading=true;assert.equal(c.detailFinancials(),null,'Never substitute live debt while loading history');
loading=false;error='Unavailable';assert.equal(c.detailFinancials(),null);
error='';rows=[];assert.equal(c.detailFinancials(),null,'Missing month must not display current debt');
await c.changeDetailMonth('all');assert.equal(c.detailFinancials().debt,12500000);
await c.changeDetailMonth('2026-12');assert.equal(month,'all','Future report months are rejected');
const html=readFileSync('src/app/app.component.html','utf8');
assert.ok(html.includes('(click)="changeDetailMonth(m)"'));
assert.ok(html.includes('detailFinancials()!.debt | kzt'));
console.log('Detail debt: selected month closing, late-payment refresh, all/current, loading, errors and missing history passed');
