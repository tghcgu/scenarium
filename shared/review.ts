import { compileScript } from './script';
import { gameIssues } from './game';
import { mediaTextKey } from './texts';
import { documentIssues } from './documents';
import { phaseScreen } from './board';
import { findAsset, normalizeAnswer, normalizeName, type Scenario } from './scenario';

const ids = (list?: { id:string }[]) => new Set(list?.map(x => x.id));

// 参照切れのほか、記入中でも保存はできるが進行に影響する設定を調べる。
export function review(sc: Scenario) {
  const out: Record<string,string[]> = Object.create(null);
  const characters = ids(sc.characters), locations = ids(sc.locations), phases = ids(sc.phases);
  const items = ids(sc.items), vars = ids(sc.variables), handouts = ids(sc.handouts), votes = ids(sc.votes);
  const pools = ids(sc.timerPools), cutins = ids(sc.cutins);
  const warn = (key:string, text:string) => {
    const list = out[key] ??= [];
    if (!list.includes(text)) list.push(text);
  };
  if (!sc.meta.title.trim()) warn('meta','シナリオ名を入力してください');
  if (sc.meta.playersMin > sc.meta.playersMax) warn('meta','プレイ人数の下限が上限を超えています');
  if (!sc.phases.length) warn('meta','フェーズがありません');
  const pcs = sc.characters.filter(c => c.playable);
  if (sc.phases.some(p => p.kind === 'charSelect') && sc.meta.playersMax > pcs.length) warn('chars','最大人数より選択できるキャラクターが少なくなっています');
  const selectCount = sc.phases.filter(p => p.kind === 'charSelect').length;
  if (selectCount > 1) warn('chars','キャラ選択が複数あります');
  const media = new Set(['asset','image','frontImage','portrait','face','cover','background','titleBg','titleBgm','nextImage','bgm','se','seId','endSeId','voiceRef','imageRef','expirySe','pdf','titleLogo']);
  function scan(section:string, label:string, value:unknown) {
    const note = (s:string) => warn(section, label+' ／ '+s);
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { for (const v of value) scan(section,label,v); return; }
    const o = value as Record<string,unknown>;
    const ref = (k:string, set:Set<string>, type:string, required=false) => {
      const id = o[k];
      if ((id || required) && (typeof id !== 'string' || !set.has(id))) note(type+'が見つかりません（'+(id || '未指定')+'）');
    };
    if (o.type === 'status') {
      const status = (value as import('./scenario').ScreenElement).status;
      if (status?.variableIds?.some(id => !sc.variables.some(v => v.id===id && v.perCharacter && v.type!=='text')))
        note('キャラの状態に表示できない変数があります');
      if (status?.meetingLocations?.some(id => !locations.has(id))) note('密談の場所が見つかりません');
      if (status?.cards==='tab' && (!status.tab || !sc.items.some(it => it.tab===status.tab))) note('所持カードのタブが見つかりません');
    }
    if (o.sys === 'progress') {
      const milestones = (value as import('./scenario').ScreenElement).milestones;
      if (!milestones?.length) note('進み具合に表示するフェーズを選んでください');
      for (const m of milestones ?? []) {
        if (!phases.has(m.phase)) note('進み具合のフェーズが見つかりません');
        if (!m.label.trim()) note('進み具合の表示名を入力してください');
      }
    }
    if (o.type === 'input') {
      const e = value as import('./scenario').ScreenElement;
      const answers = new Set<string>();
      for (const a of [...(e.answers ?? []),...(e.answerGroups ?? []).flatMap(g => g.answers)]) {
        const key = normalizeAnswer(a);
        if (!key) continue;
        if (answers.has(key)) note('正解「'+a+'」が重複しています');
        answers.add(key);
      }
      if (!answers.size) note('正解を入力してください');
    }
    if (o.do === 'goto' || o.type === 'goto' || o.op === 'visited') ref('phase',phases,'移動先のフェーズ',true);
    if (o.do === 'move' || o.op === 'at') ref('location',locations,'場所',true);
    if (o.do === 'handout' || o.op === 'hasHo') ref('handout',handouts,'HO',true);
    if (o.do === 'timerPool') ref('pool',pools,'時間プール',true);
    if (o.op === 'vote' || o.op === 'ballot') ref('phase',new Set([...phases,...votes]),'投票',true);
    if (o.op === 'char' || o.op === 'ballot') ref('char',characters,'キャラクター',true);
    if (o.type === 'character') ref('character',characters,'キャラクター',true);
    if (o.do === 'give' || o.do === 'show' || o.do === 'handout') {
      if (typeof o.to === 'string' && !['all','actor','public','owner','gm'].includes(o.to)) ref('to',characters,'配布先');
    }
    ref('item',items,'情報・アイテム',o.type==='item'||o.op==='has'||['give','take','reveal'].includes(String(o.do)));
    ref('var',vars,'変数',['set','add','random'].includes(String(o.do))||o.op==='var');
    ref('flagId',vars,'変数');
    ref('timerPoolId',pools,'時間プール');
    ref('startCutin',cutins,'開始カットイン');
    ref('resultCutin',cutins,'結果カットイン');
    ref('narratorChar',characters,'地の文の担当',o.narrator==='char');
    ref('skipIfUnassigned',characters,'未配役を確認するPC');
    ref('reader',characters,'読み手');
    if (Array.isArray(o.gives)) for (const id of o.gives) if (!items.has(id)) note('調査の山に存在しないカードがあります');
    if (o.deck && !(o.type==='item' && o.inspect)) {
      if (!Array.isArray(o.gives) || !o.gives.length) note('山札にカードを追加してください');
      else if (new Set(o.gives).size !== o.gives.length) note('山札に同じカードがあります。重複分は1枚として扱います');
    }
    if (Array.isArray(o.voteIds)) for (const id of o.voteIds) if (!votes.has(id)) note('共通の投票が見つかりません');
    if (Array.isArray(o.locations)) for (const id of o.locations) if (!locations.has(id)) note('場所が見つかりません（'+id+'）');
    for (const k of ['characters','allowedCharacterIds','initialCharacterIds','eligibleCharacterIds']) {
      const list = o[k];
      if (Array.isArray(list)) for (const id of list) if (!characters.has(id)) note('キャラクターが見つかりません（'+id+'）');
    }
    for (const [k,v] of Object.entries(o)) {
      if (typeof v === 'string' && v) {
        if (media.has(k) && !/^https?:\/\//.test(v) && !findAsset(sc.assets,v)) note('素材「'+v+'」が見つかりません');
        if (['body','text','handout','description','profile','goals','guide','gmlessGuide'].includes(k)) {
          for (const m of v.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g))
            if (!/^https?:\/\//.test(m[1]) && !findAsset(sc.assets,m[1])) note('画像「'+m[1]+'」が見つかりません');
          for (const tag of ['if','for','viewpoint']) {
            const open = v.match(new RegExp('\\[\\['+tag+'(?:[:：]|\\]\\])','gi'))?.length ?? 0;
            const close = v.match(new RegExp('\\[\\[/'+tag+'\\]\\]','gi'))?.length ?? 0;
            if (open!==close) note('[['+tag+']] の開始と終了の数が一致しません');
          }
        }
      } else if (typeof v === 'object') scan(section, k==='elements' ? label+' ／ 画面' : label,v);
    }
  }
  scan('meta','シナリオの設定',[sc.meta,sc.look]);
  const mediaById = new Map(sc.assets.map(a => [a.id, a]));
  const mediaByKey = new Map(sc.assets.map(a => [mediaTextKey(a.id), a]));
  for (const [language, translations] of Object.entries(sc.translations ?? {})) {
    for (const [key,id] of Object.entries(translations)) {
      if (!key.startsWith('assets/') || !id) continue;
      const original = mediaByKey.get(key);
      if (!original || original.kind !== mediaById.get(id)?.kind) warn('translations',language+'の差し替え素材を確認してください（'+ (original?.name ?? key) +'）');
    }
  }
  for (const p of sc.look.programs ?? []) {
    if (!p.label.trim() || !p.content.trim()) warn('meta','作品内プログラムのボタン名とHTMLを入力してください');
    if (p.place === 'overlay' && !phases.has(p.phase ?? '')) warn('meta',p.label+'を重ねるフェーズが見つかりません');
  }
  scan('hud','共通ボタン',sc.hud);
  for (const [key,list] of [['chars',sc.characters],['items',sc.items],['locs',sc.locations],['hos',sc.handouts],['vars',sc.variables],['cutins',sc.cutins],['assets',sc.assets]] as const) {
    const names = new Set<string>();
    for (const entry of list ?? []) {
      const name = normalizeName(entry.name);
      if (!name || names.has(name)) warn(key,'名前が空欄または重複しています（'+entry.name+'）');
      names.add(name);
      if ('screen' in entry && entry.capacity && (entry.initialCharacterIds?.length ?? 0)>entry.capacity) warn(key,entry.name+'の開始人数が定員を超えています');
      if (key==='hos' && 'char' in entry && entry.char && !characters.has(entry.char)) warn(key,entry.name+'の持ち主が見つかりません');
      scan(key,entry.name,entry);
    }
  }
  for (const vote of sc.votes ?? []) scan('votes',vote.title || vote.question,vote);
  for (const p of sc.phases) {
    const { board, screen } = phaseScreen(sc,p);
    if (p.kind === 'board' && p.boardSetId && !board) warn(p.id,'自由盤面セットが見つかりません');
    scan(p.id,p.name,board ? { ...p, screen } : p);
    if (p.kind==='handout' && p.documents) {
      for (const message of documentIssues(sc,p.documents)) warn(p.id,message);
    }
    if (p.game && p.kind === 'free') {
      for (const message of gameIssues(p.game)) warn(p.id,message);
      const { mode, character, scoreVar } = p.game;
      if (mode==='single' && character && !sc.characters.some(c => c.playable && c.id===character)) warn(p.id,'ゲームを担当するPCが見つかりません');
      if (scoreVar && !sc.variables.some(v => v.id===scoreVar && v.type==='number')) warn(p.id,'スコアを入れる数値変数が見つかりません');
    }
    if (p.next.type==='branch') {
      for (const target of [...p.next.branches.map(b => b.phase),p.next.else]) if (!phases.has(target)) warn(p.id,'分岐の移動先が見つかりません');
    }
    if (p.kind==='explore' && !locations.size) warn(p.id,'探索する場所を追加してください');
    if (p.kind==='vote' && !p.vote && !p.voteIds?.length) warn(p.id,'投票がありません');
    if (p.advance==='timer' && !p.timerPoolId && !p.timer) warn(p.id,'タイマーで進むには時間を指定してください');
    if (p.kind==='script') {
      for (const g of [{name:'共通台本',body:p.body ?? ''},...(p.readingGroups ?? [])]) {
        if (!g.body.trim() && (g.name!=='共通台本' || !p.readingGroups?.length)) warn(p.id,g.name+'が空です');
        for (const e of compileScript(g.body,sc,p).errors) warn(p.id,g.name+e.line+'行目 ／ '+e.message);
      }
    }
  }
  return out;
}

export function assetUsage(sc: Scenario) {
  const texts: [string,string][] = [];
  for (const [k,v] of Object.entries(sc)) {
    if (k==='assets' || !v || typeof v!=='object') continue;
    for (const o of Array.isArray(v) ? v : [v]) {
      const labels: Record<string,string> = { meta:'シナリオの設定',look:'デザイン',hud:'共通ボタン',translations:'翻訳' };
      texts.push([o.name || o.title || o.question || labels[k] || k, normalizeName(JSON.stringify(o))]);
    }
  }
  return new Map(sc.assets.map(a => {
    const keys = [a.name,a.id,a.file].filter(Boolean).map(normalizeName);
    return [a.id, texts.filter(([,s]) => keys.some(key => s.includes(key))).map(([label])=>label)];
  }));
}
