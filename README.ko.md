[![npm version](https://img.shields.io/npm/v/node-red-contrib-vibration.svg)](https://www.npmjs.com/package/node-red-contrib-vibration)
[![CI](https://github.com/HanJaemin-kr/node-red-contrib-vibration/actions/workflows/test.yml/badge.svg)](https://github.com/HanJaemin-kr/node-red-contrib-vibration/actions/workflows/test.yml)

[English](README.md) | 한국어 | [日本語](README.ja.md)

# node-red-contrib-vibration

설비 진동 분석용 Node-RED 노드입니다. 시간영역 특징값, FFT·엔벨로프 스펙트럼, 베어링·축 고장 지표,
그리고 ISO 10816 / ISO 20816 프리셋을 갖춘 심각도 구간(zone) 판정을 제공합니다.

상태 감시(condition monitoring)와 예지보전(predictive maintenance) 플로우를 위해 만들었습니다.
가속도계 파형을 받아 운영자가 판단할 수 있는 숫자로 바꾸고, 설비가 더 나쁜 구간으로 넘어가면
알람을 내며, 가능성 높은 원인까지 짚어 줍니다.

![Node-RED 편집기에서 실행한 bearing-diagnosis 예제: diagnose 노드가 외륜 결함을 high 신뢰도로 보고합니다](https://raw.githubusercontent.com/HanJaemin-kr/node-red-contrib-vibration/main/docs/images/bearing-diagnosis.png)

```
[가속도계] → [features] → [zone] → 알람 / 대시보드 / 데이터베이스
          ↘ [fft] → 스펙트럼 피크
          ↘ [diagnose] → 베어링 / 불평형 / 정렬불량 판정
```

## 체험하기

Docker가 있으면 `cd demo && docker compose up --build` 한 줄로 Node-RED, InfluxDB, Grafana가 시뮬레이션 펌프와 대시보드까지
올라간 채로 시작됩니다(http://localhost:3000). 자세한 내용은 [demo/](demo/README.md)를 보세요.

## 설치

Node-RED 팔레트 관리자에서 `node-red-contrib-vibration`을 검색하거나, 다음을 실행합니다.

```sh
cd ~/.node-red
npm install node-red-contrib-vibration
```

Node-RED 3.0 이상, Node.js 24 이상이 필요합니다. 네이티브 의존성은 없습니다.

## 노드

### features

파형(`msg.payload`, 배열 또는 typed array)의 시간영역 특징값을 계산합니다.

`count, mean, rms, peak, peakToPeak, stdDev, crestFactor, shapeFactor, impulseFactor, skewness, kurtosis`

입력이 가속도(g 또는 m/s²)이면 지정한 주파수 대역(기본 10–1000 Hz)의 **속도 RMS(mm/s)** 도
계산할 수 있습니다. 대부분의 심각도 기준표가 쓰는 값입니다.

### fft

Hann, Hamming, Blackman, rectangular 윈도우를 적용한 단측(single-sided) 진폭 스펙트럼을
윈도우의 coherent gain으로 보정해 계산합니다. 가장 큰 피크들을 보고하고, 원하면 지정한 주파수까지의
전체 스펙트럼도 함께 출력합니다.

**주파수 대역**(선택)을 지정하면 대역별 RMS를 입력 단위로 `bands: [{ name, fromHz, toHz, rms }]`에 함께
출력합니다. 대역은 Hz로 주거나, 회전속도의 차수(예: 0.5–1.5x)로 주고 회전속도를 `msg.rpm`으로 넘길 수
있습니다. 메시지마다 `msg.bands`로 설정한 대역을 덮어쓸 수 있습니다(최대 64개).

```js
msg.bands = [
  { name: '1X', fromOrder: 0.5, toOrder: 1.5 },
  { name: 'high', fromHz: 1000, toHz: 5000 }
];
```

### zone

값(보통 속도 RMS)을 **A, B, C, D** 구간으로 판정합니다.

| 프리셋 | 상태 | 경계값 |
| --- | --- | --- |
| ISO 20816-3:2022 | 현행 (개정 진행 중) | 업계 인용값 |
| ISO 20816-3 2판 (Edition 2) | 초안 | 포함하지 않음: 직접 입력 |
| ISO 10816-3:2009 | 폐지 | 업계 인용값 |
| ISO 10816-1:1995 | 폐지 | 업계 인용값 |
| 사용자 지정 (Custom) | — | 경계값과 단위를 직접 지정 |
| 기준값 대비 (Baseline-relative) | — | 설비 자체 기준값 × 배율 |

폐지된 판도 남겨 두었습니다. 아직 많은 현장이 사양서에 이 판을 적어 쓰기 때문입니다.
어떤 프리셋이든 사용자 지정 경계값으로 덮어쓸 수 있고, 메시지마다 `msg.boundaries`로 다시 덮어쓸 수
있습니다. 구간이 바뀔 때만 출력하도록 설정할 수 있으며, 이 변화는 `msg.topic`별로 따로 추적합니다.
선택 항목인 **히스테리시스**(%, 기본값 꺼짐)를 설정하면 경계값 근처의 값 때문에 구간이 오락가락하지 않습니다.
더 좋은 구간으로는 값이 경계값보다 그 비율만큼 낮아져야 돌아갑니다(5 %, 경계값 2.8 mm/s라면 2.66 mm/s 미만).
더 나쁜 구간으로는 바로 바뀝니다.

표준이 다루지 않는 설비에는 **기준값 대비(Baseline-relative)** 모드를 쓸 수 있습니다. 설비 자체의 기준값
(예: 정상일 때의 속도 RMS)에 A/B, B/C, C/D 세 배율을 곱해 경계값을 만듭니다. 기본 배율 1.25, 1.5, 2를 쓰면
기준값의 1.5배에서 주의(C 구간), 2배에서 경보(D 구간)가 됩니다. 기본 배율은 출발점일 뿐 표준에서 가져온
값이 아닙니다. 기준값은 노드에 설정하거나 `msg.baseline`으로 보낼 수 있습니다.

> **프리셋 경계값에 대하여.** 이 값들은 해당 문서에 대해 업계 문헌과 계측기 매뉴얼에서 흔히 인용되는
> 경계값입니다. 표준 원문에서 가져온 값이 아니며, 원문과 대조해 검증하지도 않았습니다. 권고값으로
> 취급하고, 실제로 쓰기 전에 직접 보유한 표준 문서나 현장의 알람 정책과 대조해 확인하세요.
> 이 프로젝트는 ISO와 관련이 없으며 ISO의 승인을 받지 않았습니다.

### envelope

엔벨로프 스펙트럼을 계산합니다. 구조 공진 주변 대역(기본 500–2000 Hz)으로 대역통과한 뒤 힐버트
변환으로 복조하고, 그 진폭 스펙트럼을 구합니다. 베어링 결함 위를 전동체가 지나갈 때처럼 반복되는
충격은 반복 주기에 해당하는 주파수의 피크로 나타납니다. `msg.band = [low, high]`로 대역을 덮어쓸 수
있고, `msg.band = 'auto'`는 메시지마다 500 Hz~10 kHz에서 충격성이 가장 큰 대역을 고릅니다.

### diagnose

진동 파형(가속도, 속도, 변위)에서 고장 원인 지표를 한 번에 계산합니다.

- **회전속도**: `msg.rpm`이 있으면 그 값을, 없으면 정격 속도 ±허용범위에서 찾은 1X 피크를 씁니다.
  피크가 뚜렷하지 않으면 정격 속도를 쓰고 경고를 남깁니다. 약 45회전보다 짧은 기록에서 추정한 속도는 관련 없는 피크일 수 있어
  역시 경고를 남깁니다. 더 긴 기록이나 측정한 `msg.rpm`을 쓰세요.
- **축 성분**: 1X, 2X, 3X 진동 속도(mm/s RMS)와 2X/1X 비율.
- **베어링 결함**: 베어링 형상값(볼 개수, 볼·피치 지름, 접촉각)이나 카탈로그 결함 차수로 BPFO, BPFI,
  BSF, FTF를 계산하고, 각각의 엔벨로프 진폭, 주변 배경 대비 비율, 연속 하모닉 개수를 냅니다.
  `msg.bearing`으로 설정을 덮어쓸 수 있습니다.
  약 45회전보다 긴 기록에서는 비율과 하모닉 개수를 30회전 단위로 나눠 평균해 구하므로, 기록이 길수록 결과가 안정됩니다.
  진폭은 기록 전체에서 구합니다.
- **판정**(선택): 결함 주파수의 1x와 2x가 함께 두드러지면 `outer-race`, `inner-race`, `ball`, `cage`
  (하모닉 3개 이상이거나 내륜 결함에 1X 측대역이 보이면 high), 1X가 우세하면 `unbalance`,
  2X가 크면 `misalignment`.
  볼 결함은 한 바퀴에 내륜과 외륜을 한 번씩 치므로 `ball`은 2x와 4x가 두드러져도 판정합니다.
  결함 주파수가 회전속도의 배수와 겹치면(예: 6203의 BSF는 1.99X) 해당 판정을 보류하고 경고를 남깁니다.
  평탄하거나 에너지가 0인 신호는 `warnings`에 항목만 남기고 판정은 내지 않습니다.
  입력은 가속도(g, m/s²), 속도(mm/s, in/s), 변위(µm, mil) 모두 가능하며 축 성분은 입력 단위와 무관하게
  항상 mm/s RMS로 보고합니다. 속도 입력은 엔벨로프 분석의 충격 감도가 떨어진다는 경고를, 변위 입력은
  경고와 함께 베어링 판정을 내지 않습니다.
  출력의 `changed`는 같은 `msg.topic`의 이전 메시지와 판정이 달라졌는지를 나타내며, "Only send when
  findings change"를 켜면 달라진 메시지만 내보냅니다.
  `msg.band`는 엔벨로프 노드와 같이 메시지마다 엔벨로프 대역을 덮어씁니다.

```js
{
  speed:   { hz: 25.0, rpm: 1500, source: 'estimated' },
  shaft:   { x1: 4.1, x2: 1.6, x3: 0.3, x2_x1: 0.39 },
  bearing: { BPFO: { order: 3.585, freq: 89.6, amp: 0.05, ratio: 355, harmonics: 4 }, ... },
  envelope:{ band: [2000, 4000], peaks: [{ frequency: 90, order: 3.6, amplitude: 0.05 }, ...] },
  findings:[{ fault: 'outer-race', confidence: 'high', evidence: 'BPFO 1x-4x above 3x background (1x ratio 355.3x)' }]
}
```

축이 여러 개인 센서는 `{ x: [...], y: [...], z: [...] }`로 보내며, 두 축만 보내도 됩니다. 회전속도를 포함해 축마다 따로 분석하고,
`findings`에는 모든 축의 판정이 모입니다. `changed`는 모든 축을 함께 비교하며, 입력 길이 제한은 축마다 적용됩니다.
`findings`, `changed`와 평탄한 출력의 `worstLevel`, `findingCount`, 수준 필드는 해당 메시지에 들어 있는 축만 다룹니다. `worstLevel`이 0이어도 빠진
축이 정상이라는 뜻은 아니므로, `y_worstLevel`처럼 축별 필드가 있는지 확인하세요.

```js
{
  axes:     { x: { speed, shaft, bearing, envelope, findings }, y: { ... }, z: { ... } },
  findings: [{ axis: 'x', fault: 'outer-race', confidence: 'high', evidence: '...' }]
}
```

> **한계.** 판정은 선별용 보조 정보이며 진단을 대신하지 않습니다. 센서 축 하나로는 불평형과 다른 1X
> 원인을 구분할 수 없습니다. 기본 문턱값(배경의 3배, 2.8 mm/s)은 출발점이므로 정상 설비와 결함 설비
> 데이터로 현장에 맞게 조정하세요. 엔벨로프 대역은 충격이 가진하는 공진을 포함해야 합니다. BSF는 볼
> 자전 주파수 1배 기준이며, 카탈로그에 따라 2배 값을 싣기도 합니다.
> 공개 녹음 데이터에서 내·외륜 결함은 절반 넘게 찾았지만 볼 결함은 대부분 놓쳤습니다.
> [벤치마크와 한계](https://github.com/HanJaemin-kr/node-red-contrib-vibration/blob/main/bench/README.md#limits-of-these-results)를 참고하세요.

### trend

수치 특징값(예: features의 `velocityRms`, diagnose의 `bearing.BPFO.ratio`)을 시간에 따라 추적해 얼마나 빠르게
변하는지 알려 줍니다(입력 속성을 `payload.velocityRms`처럼 지정). `msg.topic`마다 이력을 따로 관리하며, 출력은
`msg.payload = { value, ewma, slopePerHour, count }`입니다.

- `ewma`: 지수가중이동평균(평활 계수 0 초과 1 이하, 기본 0.2)
- `slopePerHour`: 최근 N개 샘플 또는 지정한 시간(분, 시간) 구간의 점들에 대한 최소제곱 기울기이며, 단위는 시간당
  값의 변화량입니다. 시간이 서로 다른 점이 2개 모일 때까지는 `null`입니다. **flat** 형식에서는 `null`이거나 유한한 수가
  아닌 동안 `slopePerHour`를 출력에서 뺍니다.
- `msg.timestamp`(밀리초, Date, 날짜 문자열)로 값의 시각을 지정할 수 있고, 없으면 메시지가 도착한 시각을 씁니다.
  `msg.reset`을 보내면 해당 토픽의 이력을 지웁니다.

재시작 뒤에도 이력을 유지하려면 "Keep the history in the node context"를 켜고 영속 컨텍스트 저장소(settings.js의
`contextStorage`)를 사용하세요. 기본 메모리 저장소에서는 재시작하면 사라집니다.

### 입력 길이 상한

노드는 1,048,576 샘플을 넘는 입력을 거부합니다. Node-RED의 `settings.js`에서 상한을 바꿀 수 있습니다.

```js
vibrationMaxSamples: 2097152,
```

### 결과 저장과 차트

features, fft, envelope, diagnose, trend 노드에는 **Format** 옵션이 있습니다(기본값은 기존과 같은 object).

- **Flat numbers**: `msg.payload`를 숫자만 담은 평평한 객체로 내보냅니다. 예: `rms`, `peak1_freq`, `peak1_amp`,
  `x1`, `BPFO_ratio`. diagnose는 `level_outer_race` 같은 고장별 `level_<fault>`(0 없음, 1 medium, 2 high)와
  `worstLevel`도 냅니다. `msg.tags`에는 `msg.topic`(문자열·숫자·불리언)이 `topic` 태그로 들어가고, 앞에서 설정한
  태그는 유지됩니다. [node-red-contrib-influxdb](https://flows.nodered.org/node/node-red-contrib-influxdb)에는
  change 노드로 `msg.payload`를 JSONata `[payload, tags]`로 만들어 influxdb out 노드에 연결합니다.
- **Series**(fft, envelope): `[{ x: 주파수, y: 진폭 }]`을 "Up to" 주파수까지 내보냅니다. Dashboard 2 차트용입니다.
- **Document**(features, fft, envelope, diagnose): MongoDB용 문서 하나 `{ ts, topic, meta, <노드>: 결과 }`를 내보냅니다. 필드 경로는
  `diagnose.bearing.BPFO.ratio`와 같습니다. `ts`는 `msg.timestamp`(밀리초, Date 또는 날짜 문자열)에서 만든 Date이며, 없으면 도착
  시각입니다. `meta`에는 `topic`, `node`, `sampleRate`, `unit`, 패키지 `version`이 들어가고, fft와 envelope의 단위는 `msg.unit`에서
  가져옵니다. "Include full spectrum"을 켜면 fft와 envelope는 `spectrum: [{ frequency, amplitude }]`를 최대 500개(조절 가능) 빈으로
  추가합니다. 빈이 더 많으면 이웃한 빈 묶음마다 가장 큰 빈을 남기므로 높은 피크는 정확한 주파수로 남습니다.

예제의 **store-and-chart**를 가져오면 동작하는 플로우를 볼 수 있습니다.

InfluxDB 2와 Grafana는 [grafana/](grafana/README.md)를 참고하세요. 예제 플로우(**influxdb-grafana**)와 속도 RMS와 그 추세, 베어링 지표,
고장 레벨 패널이 있는 가져오기용 대시보드가 들어 있습니다.

MongoDB는 `mongosh`에서 시계열 컬렉션과 설비별 조회용 인덱스를 한 번 만들어 두세요.

```js
db.createCollection('vibration', { timeseries: { timeField: 'ts', metaField: 'meta', granularity: 'seconds' } })
db.vibration.createIndex({ 'meta.topic': 1, 'meta.node': 1, ts: -1 })
```

그런 다음 노드를 연산이 `insertOne`인 mongodb4 노드([node-red-contrib-mongodb4](https://flows.nodered.org/node/node-red-contrib-mongodb4))에
연결합니다. 예제의 **mongodb**를 가져와 시작할 수 있습니다. MongoDB는 시계열 문서를 `meta`별로 묶기 때문에 `topic`은 `meta`에도 들어갑니다.

## 예제

**메뉴 → Import → Examples → node-red-contrib-vibration** 에서 가져오세요.

- **vibration-monitoring**: 펌프 가속도계를 모사해 features, fft, zone을 거치는 플로우입니다.
- **influxdb-grafana**: 펌프를 모사해 features, trend, diagnosis 결과를 InfluxDB에 저장하는 플로우입니다.
  [grafana/](grafana/README.md)의 Grafana 대시보드와 함께 씁니다.
- **store-and-chart**: features는 flat 출력(InfluxDB용), fft는 series 출력(차트용)으로 내보내는 플로우입니다.
- **mongodb**: features, fft, diagnose를 document 출력으로 내보내고, MongoDB 노드의 `insertOne`에 넣을 문서를 만드는 플로우입니다.
- **bearing-diagnosis**: 6205 베어링이 달린 펌프를 모사해 정상과 외륜 결함 메시지를 번갈아 보내고,
  diagnose와 envelope를 거치는 플로우입니다.
- **trend**: 두 토픽에 천천히 오르는 값을 trend 노드로 보내고, 토픽별 value, ewma, slopePerHour, count를
  debug 창에 보여 주는 플로우입니다.

## 코드에서 직접 사용

신호처리 함수는 Node-RED에 의존하지 않습니다.

```js
const { stats, fft, zones, diagnose, velocity, trend } = require('node-red-contrib-vibration');

const f = stats.features(samples);
const v = fft.velocityRmsFromAcceleration(samples, 5120, { unit: 'g' });
const vd = velocity.velocityRms(samples, 5120, { unit: 'um' }); // 변위 입력 → { rms(mm/s), band, warnings }
const zone = zones.classify(v, zones.getClass('iso20816-3-2022', 'group2-rigid').boundaries);
const d = diagnose.analyze(samples, 16384, {
    nominalRpm: 1500,
    bearing: { balls: 9, ballDiameter: 7.94, pitchDiameter: 39.04 },
    band: [2000, 4000]
});

const t = new trend.Trend({ maxPoints: 100, alpha: 0.2 });
const r = t.push(2.8, Date.now()); // { value, ewma, slopePerHour, count }
```

## 개발

```sh
npm install
npm test
```

## 기여하기

코드, 실제 설비에서 측정한 신호, 베어링 제원, 출처를 밝힌 프리셋, 번역, 버그 제보 모두 환영합니다.

- [`good first issue`](https://github.com/HanJaemin-kr/node-red-contrib-vibration/labels/good%20first%20issue)
  이슈로 시작하거나, 로드맵의 더 큰 [`help wanted`](https://github.com/HanJaemin-kr/node-red-contrib-vibration/labels/help%20wanted)
  항목을 골라 주세요.
- 질문이나 만든 플로우는 [Discussions](https://github.com/HanJaemin-kr/node-red-contrib-vibration/discussions)에 올려 주세요.
- 개발 환경과 측정 데이터 공유 방법은 [CONTRIBUTING.md](CONTRIBUTING.md)에, 행동 강령은
  [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)에 있습니다. (두 문서는 영어로 되어 있습니다.)

지금까지 기여해 주신 분들은 영어 README의 [Contributors](README.md#contributors)에 있습니다.

이 문서는 [README.md](README.md)(영어)의 번역입니다. 두 문서의 내용이 다르면 영어 README가 기준입니다.

## 라이선스

[MIT](LICENSE)
