import { extractCircuit } from './netlist.mjs';
import { analyze } from './analyze.mjs';

export function check(data, options = {}, source = 'input.enet') {
  let circuit;
  try {
    circuit = extractCircuit(data, options);
    const analysis = analyze(circuit, options);
    // 每个候选都重新跑整组分析，离线页面不需要再访问原理图。
    for (const s of analysis.suggestions) {
      const keys = circuit.keys.map(k => k.resistor === s.resistor ? {...k, ohms:s.to} : k);
      const revised = analyze({...circuit, keys}, options);
      if (revised.conflicts.length) throw new Error('候选阻值复查失败');
      s.states = revised.states;
    }
    const status = analysis.conflicts.length ? 'conflict' : 'pass';
    return {source, status, reason:'', circuit, analysis};
  } catch (err) {
    return {source, status:'review', reason:err.message, circuit:circuit??null, analysis:null};
  }
}
