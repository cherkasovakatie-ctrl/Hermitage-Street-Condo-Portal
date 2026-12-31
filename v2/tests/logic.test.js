const test=require('node:test'),a=require('node:assert/strict');require('../../portal/logic.js');const L=Logic;
test('money is read in whole cents',()=>{a.deepEqual(['400','$1,234.5','0.07','19.99','','-5','4o0','1.234'].map(L.cents),[40000,123450,7,1999,null,null,null,null])});
test('csv keeps quoted commas and line breaks',()=>a.deepEqual(L.csv('\ufeffa,"b, ""c""\nd"\r\n1,2\n\n'),[['a','b, "c"\nd'],['1','2']]));
test('unit import reports problems',()=>{a.match(L.unitsFromCsv('Name\nx').errors[0],/column named Unit/);a.equal(L.unitsFromCsv('Unit,Owner,Email\n1,,x@y.z\n1,A,bad\n,,').errors.length,3);a.equal(L.unitsFromCsv('Unit\n1\n2').units.length,2)});
test('exports cannot run formulas',()=>a.ok(L.toCsv([['=1+1',-5]]).includes('"\'=1+1","-5"')));
test('invoice status',()=>{const i={amount_cents:100,paid_cents:0,due_on:'2026-01-10'};a.deepEqual([L.status(i,'2026-01-10'),L.status(i,'2026-01-11'),L.status({...i,paid_cents:100},'2026-02-01'),L.status({...i,paid_cents:5},'2026-01-01'),L.status({...i,voided_at:'x'},'2026-02-01')],['Open','Past due','Paid','Partly paid','Void'])});
