[![npm version](https://img.shields.io/npm/v/node-red-contrib-vibration.svg)](https://www.npmjs.com/package/node-red-contrib-vibration)
[![CI](https://github.com/HanJaemin-kr/node-red-contrib-vibration/actions/workflows/test.yml/badge.svg)](https://github.com/HanJaemin-kr/node-red-contrib-vibration/actions/workflows/test.yml)

[English](README.md) | [한국어](README.ko.md) | 日本語

# node-red-contrib-vibration

設備振動解析のための Node-RED ノードです。時間領域の特徴量、FFT・エンベロープスペクトル、軸受・軸の故障指標、
そして ISO 10816 / ISO 20816 プリセットを備えた設定可能な重大度ゾーン判定を提供します。

状態監視(condition monitoring)と予知保全(predictive maintenance)のフローのために作られています。
加速度センサの波形を受け取り、オペレータが判断に使える数値に変換し、設備がより悪いゾーンに移ったときに
アラームを出し、考えられる原因まで示します。

![Node-RED エディタで実行した bearing-diagnosis の例: diagnose ノードが外輪欠陥を high の信頼度で報告しています](https://raw.githubusercontent.com/HanJaemin-kr/node-red-contrib-vibration/main/docs/images/bearing-diagnosis.png)

```
[加速度センサ] → [features] → [zone] → アラーム / ダッシュボード / データベース
              ↘ [fft] → スペクトルピーク
              ↘ [diagnose] → 軸受 / アンバランス / ミスアライメントの判定
```

## 試してみる

Docker を使う場合、`cd demo && docker compose up --build` で Node-RED、InfluxDB、Grafana が起動し、シミュレーションしたポンプと読み込み済みのダッシュボードが使えます(http://localhost:3000 を開いてください)。詳しくは [demo/](demo/README.md) を参照してください。

## インストール

Node-RED のパレット管理で `node-red-contrib-vibration` を検索するか、次を実行します。

```sh
cd ~/.node-red
npm install node-red-contrib-vibration
```

Node-RED 3.0 以上、Node.js 24 以上が必要です。ネイティブ依存はありません。

## ノード

### features

波形(`msg.payload`、配列または typed array)の時間領域の特徴量を計算します。

`count, mean, rms, peak, peakToPeak, stdDev, crestFactor, shapeFactor, impulseFactor, skewness, kurtosis`

入力が加速度(g または m/s²)の場合、指定した周波数帯域(既定 10–1000 Hz)の **速度 RMS(mm/s)** も
計算できます。多くの重大度基準表で使われる値です。

### fft

Hann、Hamming、Blackman、rectangular の窓関数を適用した片側(single-sided)振幅スペクトルを、
窓関数のコヒーレントゲインで補正して計算します。最大のピークを報告し、必要に応じて指定した周波数までの
スペクトル全体も出力します。

**周波数帯域**(任意)を指定すると、帯域ごとの RMS を入力単位で `bands: [{ name, fromHz, toHz, rms }]` として
出力に加えます。帯域は Hz で指定するか、回転速度の次数(例: 0.5–1.5x)で指定して回転速度を `msg.rpm` で
渡せます。`msg.bands` でメッセージごとに設定済みの帯域を上書きできます。

```js
msg.bands = [
  { name: '1X', fromOrder: 0.5, toOrder: 1.5 },
  { name: 'high', fromHz: 1000, toHz: 5000 }
];
```

### zone

値(通常は速度 RMS)を **A、B、C、D** のゾーンに判定します。

| プリセット | 状態 | 境界値 |
| --- | --- | --- |
| ISO 20816-3:2022 | 現行(改訂作業中) | 業界で引用される値 |
| ISO 20816-3 第2版 (Edition 2) | ドラフト | 同梱なし: 自分で入力 |
| ISO 10816-3:2009 | 廃止 | 業界で引用される値 |
| ISO 10816-1:1995 | 廃止 | 業界で引用される値 |
| カスタム (Custom) | — | 境界値と単位を自分で指定 |
| ベースライン相対 (Baseline-relative) | — | 設備自身のベースライン × 倍率 |

廃止された版も残しています。多くの現場がいまだに仕様書にこれらの版を記載しているためです。
どのプリセットもカスタム境界値で上書きでき、さらにメッセージごとに `msg.boundaries` で上書きできます。
ゾーンが変わったときだけ出力するよう設定でき、この変化は `msg.topic` ごとに別々に追跡されます。
オプションの **ヒステリシス**(%、既定はオフ)を設定すると、境界値付近の値でゾーンが行き来しなくなります。
より良いゾーンへは、値が境界値をその割合だけ下回ったときに戻ります(5 %、境界値 2.8 mm/s なら 2.66 mm/s 未満)。
より悪いゾーンへはすぐに変わります。

規格が対象としない設備には **ベースライン相対(Baseline-relative)** モードを使えます。設備自身のベースライン
(例: 正常時の速度 RMS)に A/B、B/C、C/D の 3 つの倍率を掛けて境界値を作ります。既定の倍率 1.25、1.5、2 では
ベースラインの 1.5 倍で注意(ゾーン C)、2 倍で警報(ゾーン D)になります。既定の倍率は出発点にすぎず、
規格から取った値ではありません。ベースラインはノードに設定するか、`msg.baseline` で送れます。

> **プリセットの境界値について。** これらは、該当文書について業界文献や計測器のマニュアルで一般的に
> 引用される境界値です。規格の原文から取った値ではなく、原文と照合して検証もしていません。推奨値として
> 扱い、実際に使う前に、お手元の規格文書や現場のアラーム方針と照らし合わせて確認してください。
> 本プロジェクトは ISO とは関係がなく、ISO の承認も受けていません。

### envelope

エンベロープスペクトルを計算します。構造共振の周辺帯域(既定 500–2000 Hz)でバンドパスしたあと、
ヒルベルト変換で復調し、その振幅スペクトルを求めます。転動体が軸受の欠陥上を通過するときのような
繰り返し衝撃は、その繰り返し周波数のピークとして現れます。`msg.band = [low, high]` で帯域を上書きできます。
`msg.band = 'auto'` はメッセージごとに 500 Hz~10 kHz で最も衝撃的な帯域を選びます。

### diagnose

振動波形(加速度、速度、変位)から故障原因の指標を 1 つのノードでまとめて計算します。

- **回転速度**: `msg.rpm` があればその値を、なければ定格速度 ± 許容範囲で見つけた 1X ピークを使います。
  ピークがはっきりしない場合は定格速度を使い、警告を残します。約 45 回転より短い記録から推定した速度は無関係なピークの可能性があるため、
  同じく警告を残します。より長い記録か、測定した `msg.rpm` を使ってください。
- **軸成分**: 1X、2X、3X の振動速度(mm/s RMS)と 2X/1X 比。
- **軸受欠陥**: 軸受の形状値(ボール数、ボール径・ピッチ径、接触角)またはカタログの欠陥次数から BPFO、BPFI、
  BSF、FTF を計算し、それぞれのエンベロープ振幅、周囲のバックグラウンドに対する比、連続する高調波の数を
  出力します。`msg.bearing` で設定を上書きできます。
  約 45 回転より長い記録では、比と高調波の数を 30 回転ごとに区切った平均から求めるため、記録が長いほど結果が安定します。
  振幅は記録全体から求めます。
- **判定**(任意): 欠陥周波数の 1x と 2x がともに際立つと `outer-race`、`inner-race`、`ball`、`cage`
  (高調波が 3 本以上、または内輪欠陥に 1X の側帯波が見えれば high)、1X が支配的なら `unbalance`、
  2X が大きければ `misalignment`。
  ボールの欠陥は 1 回転ごとに内輪と外輪に 1 回ずつ当たるため、`ball` は 2x と 4x が際立つ場合も判定します。
  欠陥周波数が回転速度の倍数と重なる場合(例: 6203 の BSF は 1.99X)は、その判定を保留して警告を残します。
  平坦な信号やエネルギーが 0 の信号は `warnings` に項目を残すだけで、判定は出しません。
  入力は加速度(g、m/s²)、速度(mm/s、in/s)、変位(µm、mil)のいずれも使え、軸成分は入力単位にかかわらず
  常に mm/s RMS で報告します。速度入力ではエンベロープ解析の衝撃感度が下がるという警告を、変位入力では
  警告とともに軸受の判定を出しません。
  出力の `changed` は、同じ `msg.topic` の前回のメッセージと判定が変わったかどうかを示します。
  "Only send when findings change" を有効にすると、変わったメッセージだけを送ります。
  `msg.band` は envelope ノードと同様に、メッセージごとにエンベロープ帯域を上書きします。

```js
{
  speed:   { hz: 25.0, rpm: 1500, source: 'estimated' },
  shaft:   { x1: 4.1, x2: 1.6, x3: 0.3, x2_x1: 0.39 },
  bearing: { BPFO: { order: 3.585, freq: 89.6, amp: 0.05, ratio: 355, harmonics: 4 }, ... },
  envelope:{ band: [2000, 4000], peaks: [{ frequency: 90, order: 3.6, amplitude: 0.05 }, ...] },
  findings:[{ fault: 'outer-race', confidence: 'high', evidence: 'BPFO 1x-4x above 3x background (1x ratio 355.3x)' }]
}
```

複数軸のセンサでは `{ x: [...], y: [...], z: [...] }` を送ります。2 軸だけでもかまいません。回転速度も含めて軸ごとに解析し、
`findings` にはすべての軸の判定が入ります。`changed` はすべての軸をまとめて比較し、入力長の上限は軸ごとに適用されます。
`findings`、`changed` とフラット出力の `worstLevel`、`findingCount`、レベルは、そのメッセージに含まれる軸だけを対象とします。`worstLevel` が 0 でも、
含まれていない軸が正常という意味ではありません。`y_worstLevel` のような軸ごとのフィールドがあるかを確認してください。

```js
{
  axes:     { x: { speed, shaft, bearing, envelope, findings }, y: { ... }, z: { ... } },
  findings: [{ axis: 'x', fault: 'outer-race', confidence: 'high', evidence: '...' }]
}
```

> **限界。** 判定はスクリーニングのための補助情報であり、診断の代わりにはなりません。センサ 1 軸だけでは
> アンバランスと他の 1X 原因を区別できません。既定のしきい値(バックグラウンドの 3 倍、2.8 mm/s)は
> 出発点なので、正常な設備と欠陥のある設備のデータで現場に合わせて調整してください。エンベロープ帯域には
> 衝撃で励振される共振が含まれている必要があります。BSF はボール自転周波数の 1 倍を基準としており、
> カタログによってはその 2 倍の値を載せているものもあります。
> 公開データでは内輪・外輪の欠陥は半数以上を検出しましたが、ボールの欠陥はほとんど見逃しました。
> [ベンチマークとその限界](https://github.com/HanJaemin-kr/node-red-contrib-vibration/blob/main/bench/README.md#limits-of-these-results)を参照してください。

### trend

数値の特徴量を時間の経過とともに追跡し、変化の速さを報告します。例えば `features` の `velocityRms` や `diagnose` の `bearing.BPFO.ratio` です(入力プロパティに `payload.velocityRms` を設定)。履歴は `msg.topic` ごとに保持されます。出力は `msg.payload = { value, ewma, slopePerHour, count }` です。

- `ewma` は指数加重移動平均です(平滑化係数 0〜1、既定 0.2)。
- `slopePerHour` は、直近 N サンプルまたは分・時間単位の時間範囲のウィンドウに対する、1時間あたりの値の単位での最小二乗法による傾きです。ウィンドウ内に時刻の異なる点が2つ入るまでは `null` です。**flat** 形式では、`null` または有限の数でない間は `slopePerHour` を出力しません。
- `msg.timestamp`(ミリ秒、Date、または日付文字列)で値の時刻を指定できます。指定しない場合は到着時刻が使われます。`msg.reset` でそのトピックの履歴を消去します。

再起動後も履歴を保持するには、「Keep the history in the node context」を有効にし、永続化されるコンテキストストア(`settings.js` の `contextStorage`)を使ってください。既定のメモリ内ストアでは再起動時に失われます。

### 入力長の上限

ノードは 1,048,576 サンプルを超える入力を拒否します。Node-RED の `settings.js` で上限を変更できます。

```js
vibrationMaxSamples: 2097152,
```

### 結果の保存とチャート表示

`features`、`fft`、`envelope`、`diagnose`、`trend` には Format オプションがあります(既定は object で、従来どおりです)。

- **Flat numbers**: `msg.payload` を数値だけのフラットなオブジェクトとして書き出します。例えば `rms`、`peak1_freq`、`peak1_amp`、`x1`、`BPFO_ratio`、そして `diagnose` では `level_outer_race` のような `level_<fault>`(0: なし、1: medium、2: high)と `worstLevel` です。`msg.tags` には `msg.topic`(文字列、数値、真偽値)から `topic` が入り、フローで先に設定されたタグは保持されます。[node-red-contrib-influxdb](https://flows.nodered.org/node/node-red-contrib-influxdb) で使う場合は、change ノードで結合し(`msg.payload` = JSONata `[payload, tags]`)、influxdb out ノードに接続してください。
- **Series**(`fft` と `envelope`): `[{ x: frequency, y: amplitude }]` を書き出します。「Up to」周波数で制限され、Dashboard 2 のチャート用です。
- **Document**(`features`、`fft`、`envelope`、`diagnose`): MongoDB 用のドキュメント 1 件 `{ ts, topic, meta, <ノード>: 結果 }` を書き出します。フィールドのパスは `diagnose.bearing.BPFO.ratio` のようになります。`ts` は `msg.timestamp`(ミリ秒、Date または日付文字列)から作る Date で、なければ到着時刻です。`meta` には `topic`、`node`、`sampleRate`、`unit`、パッケージの `version` が入り、`fft` と `envelope` の単位は `msg.unit` から取ります。「Include full spectrum」を有効にすると、`fft` と `envelope` は `spectrum: [{ frequency, amplitude }]` を最大 500 ビン(変更可能)で追加します。ビンがそれより多い場合は、隣り合うビンのグループごとに最大のビンを残すので、高いピークは正確な周波数のまま残ります。

動作するフローは、サンプルの **store-and-chart** を読み込んでください。

InfluxDB 2 と Grafana については [grafana/](grafana/README.md) を参照してください。サンプルフロー(**influxdb-grafana**)と、速度 RMS とその傾向、軸受指標、欠陥レベルを表示する読み込み可能なダッシュボードがあります。

MongoDB では、時系列コレクションと機械ごとの検索用インデックスを `mongosh` で一度だけ作成してください。

```js
db.createCollection('vibration', { timeseries: { timeField: 'ts', metaField: 'meta', granularity: 'seconds' } })
db.vibration.createIndex({ 'meta.topic': 1, 'meta.node': 1, ts: -1 })
```

次に、操作を `insertOne` にした mongodb4 ノード([node-red-contrib-mongodb4](https://flows.nodered.org/node/node-red-contrib-mongodb4))に接続します。サンプルの **mongodb** を読み込んで始められます。MongoDB は時系列のドキュメントを `meta` ごとにまとめるため、`topic` は `meta` にも入ります。

## 例

**メニュー → Import → Examples → node-red-contrib-vibration** から読み込んでください。

- **vibration-monitoring**: ポンプの加速度センサを模擬し、features、fft、zone を通すフローです。
- **bearing-diagnosis**: 6205 軸受を備えたポンプを模擬し、正常と外輪欠陥のメッセージを交互に送って、
  diagnose と envelope を通すフローです。
- **influxdb-grafana**: ポンプを模擬し、特徴量、傾向、診断結果を InfluxDB に書き込んで、`grafana/` の Grafana ダッシュボードに表示するフローです。
- **store-and-chart**: features を flat 出力(InfluxDB 用)、fft を series 出力(チャート用)で実行するフローです。
- **mongodb**: features、fft、diagnose を document 出力で実行し、MongoDB ノードの `insertOne` に渡すドキュメントを作るフローです。
- **trend**: ゆっくり上昇する値を 2 つのトピックで trend ノードに送り、debug ノードでトピックごとの value、ewma、slopePerHour、count を表示するフローです。

## コードから直接使う

信号処理の関数は Node-RED に依存しません。

```js
const { stats, fft, zones, diagnose } = require('node-red-contrib-vibration');

const f = stats.features(samples);
const v = fft.velocityRmsFromAcceleration(samples, 5120, { unit: 'g' });
const zone = zones.classify(v, zones.getClass('iso20816-3-2022', 'group2-rigid').boundaries);
const d = diagnose.analyze(samples, 16384, {
    nominalRpm: 1500,
    bearing: { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04 },
    band: [2000, 4000]
});
```

## 開発

```sh
npm install
npm test
```

## コントリビュート

コード、実際の設備で測定した信号、軸受の諸元、出典を明記したプリセット、翻訳、バグ報告、どれも歓迎します。

- [`good first issue`](https://github.com/HanJaemin-kr/node-red-contrib-vibration/labels/good%20first%20issue)
  の Issue から始めるか、ロードマップのより大きな [`help wanted`](https://github.com/HanJaemin-kr/node-red-contrib-vibration/labels/help%20wanted)
  の項目を選んでください。
- 質問や作ったフローは [Discussions](https://github.com/HanJaemin-kr/node-red-contrib-vibration/discussions) に投稿してください。
- 開発環境と測定データの共有方法は [CONTRIBUTING.md](CONTRIBUTING.md) に、行動規範は
  [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) にあります。(どちらも英語の文書です。)

これまでのコントリビューターは、英語の README の [Contributors](README.md#contributors) に掲載しています。

この文書は [README.md](README.md)(英語)の翻訳です。両者の内容が異なる場合は、英語の README が優先されます。

## ライセンス

[MIT](LICENSE)
