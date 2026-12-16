import { createElement, createPhase, newId, type Phase, type Scenario, type ScreenElement } from './scenario';

export type Presenter = { character: string; seconds: number };

function uniqueName(base: string, entries: { name: string }[]) {
  const used = new Set(entries.map(e => e.name));
  let name = base;
  for (let i = 2; used.has(name); i++) name = base + ' ' + i;
  return name;
}

// 編集用の下書きにまとめて追加する。作成後は普通の盤面と処理として編集できる。
export function insertPresentation(sc: Scenario, after: string, speakers: Presenter[], keepTime: boolean) {
  const anchor = after ? sc.phases.findIndex(p => p.id === after) : -1;
  if (after && anchor < 0) throw Error('追加先が見つかりません。もう一度選び直してください。');
  if (!speakers.length || new Set(speakers.map(s => s.character)).size !== speakers.length)
    throw Error('発表者を重複しないように選んでください。');
  const roster = speakers.map(({ character, seconds }) => {
    const pc = sc.characters.find(c => c.playable && c.id === character);
    if (!pc) throw Error('発表者に指定したPCが見つかりません。');
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400) throw Error('持ち時間は1〜86400秒の整数で入力してください。');
    return { pc, seconds };
  });
  const flag = newId('var');
  sc.variables.push({ id: flag, name: uniqueName('推理発表の番が終了',sc.variables), type:'flag', initial:false, perCharacter:true });
  const phases = roster.map(({pc, seconds},i): Phase => {
    const name = '推理発表　' + pc.name;
    const hasImage = !!pc.portrait;
    const elements: ScreenElement[] = [
      ...(hasImage ? [{ ...createElement('character'), character:pc.id, x:8, y:18, w:30, h:69 }] : []),
      { ...createElement('text'), x:hasImage ? 39 : 11, y:24, w:hasImage ? 53 : 78, h:23,
        label:pc.name, style:{ fg:'#f4ebd8', size:6, align:'center' } },
      { ...createElement('text'), x:hasImage ? 39 : 11, y:47, w:hasImage ? 53 : 78, h:13,
        label:'推理を発表してください', style:{ fg:'#cead61', size:3.4, align:'center' } },
      { ...createElement('button'), x:hasImage ? 53 : 37.5, y:68, w:25, h:10,
        style:{ bg:'#c8a03c', fg:'#17140c', size:3.4, radius:2 },
        label:'発表を終える', visibleTo:[pc.id,'gm'], onClick:[{do:'next'}] },
    ];
    const p: Phase = {
      ...createPhase('board',name), body:'', screen:{elements}, advance:'timer', timer:seconds,
      sceneMark:'present', progressLabel:`${i+1} / ${roster.length}`, gmNextLabel:i+1 < roster.length ? '次の発表者へ' : '推理発表を終える',
      skipIfUnassigned:pc.id,
      guide:'未配役の人は自動で飛ばします。発表者本人も発表を早めに終えられます。',
      onEnter:[{do:'set',var:flag,char:pc.id,value:false}], onExit:[{do:'set',var:flag,char:pc.id,value:true}],
    };
    if (keepTime) {
      const pools = sc.timerPools ??= [];
      p.timerPoolId = newId('pool');
      pools.push({id:p.timerPoolId,name:uniqueName(name,pools),initialSeconds:seconds,display:'present'});
    }
    return p;
  });
  // 元の進行先は最後の発表に引き継ぐ。既存フェーズを直接指定している他の経路は変更しない。
  if (anchor >= 0) {
    phases[phases.length-1].next = sc.phases[anchor].next;
    sc.phases[anchor].next = {type:'next'};
  }
  sc.phases.splice(anchor+1,0,...phases);
  return phases[0].id;
}
