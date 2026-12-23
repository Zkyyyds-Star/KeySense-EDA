import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {check} from '../src/check.mjs';
import {resistance,extractCircuit} from '../src/netlist.mjs';

function fixture(name='conflict') {
  return JSON.parse(readFileSync(new URL('../examples/'+name+'.enet',import.meta.url),'utf8'));
}
const part = (data,ref)=>Object.values(data.components).find(x=>x.props.Designator===ref);
test('指定预期按键数后，采样端断开整条支路也要提示复核',()=>{
  const d=fixture('normal');
  assert.equal(check(d,{expect:3}).status,'pass');
  Object.values(part(d,'R4').pinInfoMap).find(p=>p.net==='ADC_KEY').net='';
  const result=check(d,{expect:3});
  assert.equal(result.status,'review');
  assert.match(result.reason,/预期 3.*2 个/);
});
test('四份嘉立创网表读取，支路顺序与元件字典插入顺序无关',()=>{
  for (const [file,expected] of Object.entries({conflict:'conflict',fixed:'pass',normal:'pass',broken:'review'})){
    const data=fixture(file);
    data.components=Object.fromEntries(Object.entries(data.components).reverse());
    const r=check(data);
    assert.equal(r.status,expected);
    if (file==='broken') assert.match(r.reason,/SW3/);
    else assert.deepEqual(r.circuit.keys.map(k=>k.resistor),['R2','R3','R4']);
  }
});
test('1.2k 与两键并联重叠，首选方案与实际换阻工程的所有区间一致',()=>{
  const {analysis:a}=check(fixture());
  assert.deepEqual(a.conflicts,[{a:'SW3',b:'SW1+SW2',low:428,high:449}]);
  assert.equal(a.suggestions[0].to,1100);
  assert.deepEqual(a.suggestions[0].states,check(fixture('fixed')).analysis.states);
});
test('缺容差时拒判，缺省值只用于缺失项，格式歧义不能静默覆盖',()=>{
  const data=fixture();
  delete part(data,'R3').props.Tolerance;
  assert.equal(check(data).status,'review');
  const r=extractCircuit(data,{tolerance:0.05});
  assert.deepEqual(r.keys.map(k=>k.tolerance),[0.01,0.05,0.01]);
  part(data,'R3').props.Tolerance='±1,5%';
  assert.equal(check(data,{tolerance:0.01}).status,'review');
});
test('能区分不同阻值单位，不猜测物料编码',()=>{
  for (const [txt,n] of [['10 kΩ',10000],['1K2',1200],['2R2',2.2],['3M3',3300000],['100',100]]) assert.equal(resistance(txt),n);
  for (const txt of ['100mΩ','1.2K3','1K 1%','10kΩ-20kΩ','=Value','2E3','']) assert.ok(Number.isNaN(resistance(txt)));
});
test('额外负载、支路分叉、错误高阻声明均不能放行',()=>{
  const data=fixture('normal');
  data.components.mcu={props:{Designator:'U1'},pinInfoMap:{3:{number:'3',net:'ADC_KEY'}}};
  assert.equal(check(data).status,'review');
  assert.equal(check(data,{sense:'U1.2'}).status,'review');
  assert.equal(check(data,{sense:'U1.3'}).status,'pass');
  data.components.mcu.pinInfoMap[4]={net:extractCircuit(fixture('normal')).keys[0].via};
  assert.equal(check(data,{sense:'U1.3'}).status,'review');
});
test('错误的输入类型、重复位号、缺少阻值、常闭开关均不可判通过',()=>{
  for (const data of [null,{},[],{version:'2.0.0',components:[]}]) assert.equal(check(data).status,'review');
  const d=fixture('normal');
  part(d,'R2').props.Designator='R3';
  assert.match(check(d).reason,/重复/);
  const b=fixture('normal');
  delete part(b,'R3').props.Value;
  assert.match(check(b).reason,/R3/);
  const c=fixture('normal');
  part(c,'SW1').props.Description='常闭开关';
  assert.equal(check(c).status,'review');
});
test('只变容差就能改变结论，输入对象保持原样',()=>{
  const d=fixture();
  part(d,'R4').props.Value='1.3kΩ';
  assert.equal(check(d).status,'pass');
  for (const e of Object.values(d.components)) if (e.props.Designator.startsWith('R')) e.props.Tolerance='5%';
  const copy=structuredClone(d);
  const a=check(d).analysis;
  assert.deepEqual(a.conflicts,[{a:'SW3',b:'SW1+SW2',low:428,high:482}]);
  assert.deepEqual(d,copy);
});
