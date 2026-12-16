import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultMediaOptions, fitSize, optimizeFile, pcmWave, staticPng } from '../client/src/lib/optimize';

test('長辺の上限は拡大せず、縦長・横長・極端な比率でも1px以上', () => {
  assert.deepEqual(fitSize(4000,2000,1920),[1920,960]);
  assert.deepEqual(fitSize(300,400,1920),[300,400]);
  assert.deepEqual(fitSize(1000,4000,1920),[480,1920]);
  assert.deepEqual(fitSize(1,9000,1280),[1,1280]);
});

test('アニメーションPNGは変換せず、静止PNGのデータ内の同名文字列は許容', async () => {
  const png = (animated:boolean) => {
    const bytes=new ArrayBuffer(8+25+(animated ? 20 : 0)+16);
    const view=new DataView(bytes);
    view.setUint32(0,0x89504e47);
    view.setUint32(4,0x0d0a1a0a);
    view.setUint32(8,13);
    view.setUint32(12,0x49484452);
    if (animated) {
      view.setUint32(33,8);
      view.setUint32(37,0x6163544c);
    }
    const start=animated ? 53 : 33;
    view.setUint32(start,4);
    view.setUint32(start+4,0x49444154);
    view.setUint32(start+8,0x6163544c);
    return view;
  };
  assert.equal(staticPng(png(false)),true);
  assert.equal(staticPng(png(true)),false);
  const apng=new File([png(true).buffer as ArrayBuffer],'動く.png',{type:'image/png'});
  const result=await optimizeFile(apng,defaultMediaOptions);
  assert.equal(result.original,apng);
  assert.equal(result.smaller,undefined);
});

test('WAVは左右を交互に記録して振幅を16bitの範囲に収める', async () => {
  const channels = [new Float32Array([-2,0,0.5]),new Float32Array([2,-0.5,0])];
  const bytes=pcmWave({numberOfChannels:2,sampleRate:24000,length:3,getChannelData:i => channels[i]});
  const view=new DataView(bytes);
  assert.equal(view.getUint32(4,true),bytes.byteLength-8);
  assert.equal(view.getUint16(22,true),2);
  assert.equal(view.getUint32(24,true),24000);
  assert.equal(view.getUint32(28,true),96000);
  assert.equal(view.getUint32(40,true),12);
  assert.deepEqual(Array.from({length:6},(_,i) => view.getInt16(44+i*2,true)),[-32768,32767,0,-16384,16384,0]);
  const original=new File([bytes],'風の音.wav',{type:'audio/wav'});
  const result=await optimizeFile(original,defaultMediaOptions);
  assert.equal(result.original,original);
  assert.equal(result.smaller,undefined);
  assert.match(result.note,/範囲内/);
});

test('対象外・読み込めない形式を選んでも元のファイルを維持', async () => {
  for (const name of ['broken.png','movie.mp4','old.gif','original.webp','info.pdf','music.mp3','broken.wav']) {
    const file=new File(['壊れたデータ'],name);
    const preview=await optimizeFile(file,defaultMediaOptions);
    assert.equal(preview.original,file);
    assert.equal(preview.smaller,undefined);
  }
});
