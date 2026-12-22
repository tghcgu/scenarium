# 作品制作のためのAI向けガイド

この文書は {APP_NAME} のシナリオエディターで読める作品を作るための仕様です。ファイル形式は scenarium/1 です。作品名や人物名、秘密、到達条件を決め、最初に実際に遊べる短い流れを作ると確認しやすくなります。

## JSONの作り方

- UTF-8のJSONオブジェクトを1つ書きます。下の例と末尾の型定義を参照してください。型の「?」が付く項目は省略できます。コメントや末尾のカンマは使えません。
- id は種類ごとに重複しない半角英数字とアンダースコアで付けます。配布先や分岐などの参照には同じidを使います。台本中の指定は登録名でも書けます。
- 各フェーズに進み方 advance と移動先 next が必要です。上から順に進むときは {"type":"next"}、最後は {"type":"end"} を指定します。自動進行の無限ループに注意してください。
- 初期の秘密は characters[].handout に、後から渡す秘密は handouts に書きます。公開プロフィールや共有資料に個別の秘密を書かないでください。正解や秘密を含む作品ファイルはプレイヤーに渡さず、参加URLを使います。
- 素材がないときは assets を空の配列にします。画像・音声・動画・PDFは作者が画面で登録します。既存作品を修正するときは、id・file・kind と参照関係を維持します。
- Discordの認証情報や部屋のキーは作品に含めません。トップから新規に読み込むと非公開で登録されます。設定の確認とテストプレイを行ってください。

## 名前の変化と個人目標

- キャラの variants は最初に条件が成立した1件が使われます。台本の話者は元の名前で書きます。例えば {"id":"v_real","condition":{"op":"var","var":"revealed"},"name":"探偵","image":"portrait_real"} で名前と立ち絵が変わります。変化後の素材を assets に登録してください。
- PCの missions は本人のHOと同じ公開範囲です。例えば {"id":"m_key","title":"鍵を守る","score":2,"condition":{"op":"has","item":"key","char":"actor"}} は、本人が最後まで鍵を持っていれば2点です。変化とミッションの条件で actor はそのPCを指します。
- タイトルロゴには look.titleLogo で画像IDを指定します。look.logoMotion は none・fade・slide・zoom・shine・reveal から選びます。

## 最小の作品例

```json
{
  "format":"scenarium/1","id":"sc_letter",
  "meta":{"title":"あの日の手紙","playersMin":1,"playersMax":1,"gmMode":"both"},
  "look":{"textUnit":"paragraph","autoSprite":true},
  "characters":[{"id":"c_aki","name":"秋","playable":true,"handout":"机の手紙を書いたのはあなたです。"}],
  "assets":[],"items":[],"variables":[],
  "phases":[
    {"id":"p_cast","name":"配役","kind":"charSelect","advance":"auto","next":{"type":"next"}},
    {"id":"p_read","name":"手紙","kind":"script","body":"机の上には、開いた封筒がある。\\n\\n秋「覚えていたんだね」","advance":"auto","next":{"type":"end"},"isEnding":true,"endingName":"再会"}
  ]
}
```
