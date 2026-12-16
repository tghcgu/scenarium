// ブラウザ内の変換。保存済みの素材や選んだ原本には触れない。
export type MediaOptions = { edge:number; quality:number; rate:number };
export type MediaPreview = { original:File; smaller?:File; note:string };
export const uploadLimit = 24 * 1024 * 1024;
export const defaultMediaOptions:MediaOptions = { edge:2560, quality:85, rate:32000 };

export function formatBytes(bytes:number) {
  if (bytes < 1024) return bytes+' B';
  if (bytes < 1024 * 1024) return (bytes/1024).toFixed(1)+' KiB';
  return (bytes/(1024 * 1024)).toFixed(2)+' MiB';
}

export function fitSize(width:number, height:number, edge:number) {
  const scale = Math.min(1,edge / Math.max(width,height));
  return [Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale))];
}

// APNGの制御チャンクは最初の画像データより前。画像データ内での文字の偶然の一致を避ける。
export function staticPng(view:DataView) {
  if (view.byteLength<33 || view.getUint32(0)!==0x89504e47 || view.getUint32(4)!==0x0d0a1a0a) return false;
  for (let offset=8; offset+12<=view.byteLength;) {
    const size=view.getUint32(offset);
    if (offset+12+size>view.byteLength) return false;
    const tag=view.getUint32(offset+4);
    if (tag===0x6163544c) return false; // acTL
    if (tag===0x49444154) return true; // IDAT
    offset+=12+size;
  }
  return false;
}

async function webp(original:File, options:MediaOptions):Promise<MediaPreview> {
  const bitmap = await createImageBitmap(original);
  try {
    const [width,height] = fitSize(bitmap.width,bitmap.height,options.edge);
    const canvas = document.createElement('canvas');
    canvas.width=width;
    canvas.height=height;
    const ctx=canvas.getContext('2d');
    if (!ctx) throw Error();
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(bitmap,0,0,width,height);
    const blob = await new Promise<Blob|null>(resolve => canvas.toBlob(resolve,'image/webp',options.quality/100));
    if (blob?.type!=='image/webp') throw Error();
    const smaller=new File([blob],original.name.replace(/\.[^.]+$/i,'.webp'),{type:'image/webp'});
    return { original, smaller, note:'WebP　'+width+' × '+height };
  } finally { bitmap.close(); }
}

function wavInfo(view:DataView) {
  if (view.byteLength < 44 || view.getUint32(0)!==0x52494646 || view.getUint32(8)!==0x57415645) return;
  for (let offset=12;offset+8<=view.byteLength;) {
    const size = view.getUint32(offset+4,true);
    if (offset+8+size > view.byteLength) return;
    if (view.getUint32(offset)===0x666d7420 && size>=16) { // fmt
      const format=view.getUint16(offset+8,true), channels=view.getUint16(offset+10,true);
      const rate=view.getUint32(offset+12,true), bits=view.getUint16(offset+22,true);
      if (![1,3].includes(format) || channels<1 || channels>2 || rate<8000 || rate>192000 || bits<16) return;
      return {channels,rate,bits};
    }
    offset+=8+size+(size%2);
  }
}

// 非圧縮のPCM16。左右を混ぜず、チャンネルの順番を保持する。
export function pcmWave(buffer: Pick<AudioBuffer,'sampleRate'|'length'|'numberOfChannels'|'getChannelData'>) {
  const {sampleRate,length,numberOfChannels:n} = buffer;
  const dataBytes=length*n*2;
  const bytes=new ArrayBuffer(44+dataBytes);
  const view=new DataView(bytes);
  view.setUint32(0,0x52494646); // RIFF
  view.setUint32(4,36+dataBytes,true);
  view.setUint32(8,0x57415645); // WAVE
  view.setUint32(12,0x666d7420); // fmt
  view.setUint32(16,16,true);
  view.setUint16(20,1,true);
  view.setUint16(22,n,true);
  view.setUint32(24,sampleRate,true);
  view.setUint32(28,sampleRate*n*2,true);
  view.setUint16(32,n*2,true);
  view.setUint16(34,16,true);
  view.setUint32(36,0x64617461); // data
  view.setUint32(40,dataBytes,true);
  for (let channel=0;channel<n;channel++) {
    const samples=buffer.getChannelData(channel);
    for (let i=0;i<length;i++) {
      const v=Math.max(-1,Math.min(1,samples[i]));
      view.setInt16(44+2*(i*n+channel),Math.round(v*(v<0 ? 32768 : 32767)),true);
    }
  }
  return bytes;
}

async function wave(original:File, limit:number):Promise<MediaPreview> {
  const input = await original.arrayBuffer();
  const info=wavInfo(new DataView(input));
  if (!info) return { original, note:'対象外のWAV形式' };
  const target=Math.min(info.rate,limit);
  if (target===info.rate && info.bits===16) return { original,note:'指定した音質の範囲内' };
  // decodeAudioDataでコンテキストの周波数へリサンプリング。原音を再生せずに処理する。
  const ctx=new OfflineAudioContext(info.channels,1,target);
  const audio=await ctx.decodeAudioData(input);
  if (audio.numberOfChannels!==info.channels || audio.sampleRate!==target) throw Error();
  const smaller=new File([pcmWave(audio)],original.name,{type:'audio/wav'});
  return { original, smaller, note:'WAV　'+target/1000+' kHz・16bit' };
}

export async function optimizeFile(original:File, options:MediaOptions):Promise<MediaPreview> {
  const skip = {original,note:'変換対象外'};
  const image=options.edge && /\.(png|jpe?g)$/i.test(original.name);
  const audio=options.rate && /\.wav$/i.test(original.name);
  if (!image && !audio) return skip;
  if (original.size>64*1024*1024) return {original,note:'変換できる上限は64MiBです'};
  try {
    if (image) {
      if (/\.png$/i.test(original.name)) {
        if (!staticPng(new DataView(await original.arrayBuffer()))) return {original,note:'アニメーションまたは不明なPNG形式'};
      } else if (new DataView(await original.slice(0,2).arrayBuffer()).getUint16(0)!==0xffd8) return skip;
    }
    const preview = image ? await webp(original,options) : await wave(original,options.rate);
    return preview.smaller && preview.smaller.size>=original.size ? {original,note:'原本の方が小さいか同じ大きさ'} : preview;
  } catch {
    return { original,note:'このブラウザで変換できませんでした' };
  }
}
