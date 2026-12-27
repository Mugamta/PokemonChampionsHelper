# 아키텍처

## 디렉터리

```
pages/                 라우트 (아래 표)
layouts/default.vue    AppHeader + 데이터 로딩 대기 + 푸터
components/
  AppHeader.vue        로고, 메뉴, 레귤레이션 선택(상태·진행 기간), 시계, 통계 수집 기간, 언어 전환. onMounted 에서 데이터 로드 + 예전 파티 이전
  ui/                  PokeSprite, ItemIcon, TypeBadge, CategoryBadge, HpBar, DamageCell, RankControl, LazyField, LazyTooltip,
                       TypeGroup(포켓몬 타입 + 방어 상성 툴팁), TypeTip(상성 툴팁 내용)
  team/                SlotEditor(슬롯 편집), SlotCard(읽기 전용 카드), SpeciesPicker / ItemPicker / MovePicker / NaturePicker,
                       FormToggle(배틀 폼 토글 / 캐스퐁 날씨 버튼), PreviewConditions(결정력 미리보기 조건: 날씨·필드·상태이상·랭크),
                       TypeConsistency(파티 전원에게 1배 이상 들어가는 공격 타입 한 줄),
                       PartyRecog(파티 화면 "스크린샷으로 입력" 버튼 + 다이얼로그: 게임 파티 요약 화면 → 내 파티 6칸)
  battle/              EntryView(선출), BattleView(배틀) 와 그 하위 패널들 (DamageInput = 데미지 / 체력 전후 입력칸,
                       ActionPanel = 이번 턴 행동 → 칸마다 ActionSlot + 상대 확정 OppConfirm)
                       (SpeedPanel = 상대 스피드 구간 막대, EstimatePanel = 상대 배분 추정, SlotMini = 선출 화면의 접은 슬롯 한 줄,
                       RecommendPanel = 추천 플레이 (싱글) / RecommendDoubles = 더블 — 행동 패널 제목 줄의 "추천 플레이" 버튼으로 여는 다이얼로그, 열려 있는 동안만 계산,
                       RecommendLog = 추천과 실제 행동 비교, RecommendWeights = 가중치 입력(미리 정한 값),
                       RecommendOppChips = 상대 예상 선택지 칩(비중 조정), PickRecommend = 선출 화면 선출·선두 추천,
                       ScreenRecog = 선출 화면 "스크린샷 인식" 버튼 + 다이얼로그, BattleRecog = 배틀 화면 "스크린샷" 버튼 + 다이얼로그(싱글),
                       RecogInput = 두 다이얼로그 공용 스크린샷 입력 영역: 붙여넣기·끌어 놓기·파일·화면 공유)
  perf/                포켓몬 성능표: BulkTable / PowerTable / SpeedTable, MonCell(포켓몬 칸)
  usage/               사용률 통계 화면: MonDetail(고른 포켓몬의 기술·도구·특성·배분·함께 쓴 포켓몬·월별 순위 추이)
  tune/                세부조정: RankList(결정력·내구 순 탭), SpeedList(스피드 조정 탭), OppHead·OppCell(표의 상대 열: 이름·도구·특성·성격·능력P 6칸·조정 버튼, 열로 나눠 세로 정렬), OppEditor(상대 하나 조정 다이얼로그), RankStatus(랭크·상태이상 입력 두 줄), ChangeList("변화" 패널), SpeedBadge(상대 실전 스피드 칸, 나보다 빠름/느림 색)
  vs/                  VS 화면: MonPanel(한쪽 포켓몬 입력), UsageHints(통계 특성·배분), ResultCard(공격 → 방어 결과)
  guide/               도움말: GuideText(문구 속 `[m:id]` `[a:id]` `[i:id]` `[t:type]` → 도감 링크·타입 배지), GuideDefs(항목 이름 + 짧은 설명 줄 목록)
  patch/               패치 내역: MonList(도감 번호 순·세대별 포켓몬 목록, 도감 링크)
composables/           상태 + 계산 연결 (아래 표)
  battle/              useBattle 의 층별 구현 (index.ts 가 없어 자동 import 대상 아님, 아래 "배틀 상태")
utils/                 순수 계산 (tests/ 에서 테스트): types.ts, stats.ts, damage.ts, ko.ts, typeCheck.ts(타입 상성 도우미),
                       moveBlock.ts(변화기·상태이상·강제 교체가 통하지 않는 이유, 흡수 특성 반응), guard.ts(방어 기술에 막힘·접촉 반응), guideText.ts(도움말 문구 토큰 해석, 랭크 배율·우선도 표),
                       speedInference.ts(선후공 → 상대 스피드 구간), statInference.ts(데미지 → 상대 배분 격자),
                       perfTable.ts(성능표 내구·결정력·스피드), autoSet.ts(상대 포켓몬 자동 배치), accuracy.ts(명중·급소),
                       recommend.ts(추천 플레이 이득표·점수), pickRecommend.ts(선출 조합 순위), vs.ts(VS 화면 상태·필드·행동 순서), tune.ts(세부조정 주력기·KO 분류·집계),
                       screenRecog.ts(선출 화면 스크린샷 → 칸 찾기·아이콘 매칭·성별 기호·OCR 글자 보정 / 배틀 화면 → 이름표 찾기·아이콘·HP 바·HP 글자),
                       partyRecog.ts(파티 요약 화면 → 카드 6장·탭·글자 칸·성별, 실능치 → 성격·능력 포인트 역산, 읽은 글자 → 슬롯 값)
plugins/locale.client.ts  언어 선택 (localStorage 'pch_lang' → 브라우저 언어 → en)
plugins/theme.client.ts   화면 테마 낮/밤/시스템 (localStorage 'pch_theme', 없으면 시스템) → <html data-theme> + Vuetify 테마
plugins/page-loading.client.ts  페이지 이동 시 로딩 오버레이(UiPageLoading, "도감을 불러오는 중") 를 먼저 그린 뒤 이동, page:finish·page:loading:end 에서 끔. 같은 페이지(라우트 레코드) 안의 이동은 제외
i18n/locales/          화면 문구 ko/en/ja (.json) + Vuetify 문구 병합(.ts)
public/data/           게임 데이터 (scripts/build-data.mjs 생성물)
public/sprites/        포켓몬/도구 스프라이트 (생성물)
scripts/               build-data.mjs + sources/ (PP, 한국어 도구명 보강, 레귤레이션 목록)
tests/                 vitest. nuxt-env.ts = Nuxt 자동 import 를 흉내 내서 composables(useBattle 등)를 테스트
```

Nuxt 컴포넌트 이름은 폴더 접두사가 붙는다: `components/team/SlotEditor.vue` → `<TeamSlotEditor>`,
`components/battle/BattleView.vue` → `<BattleView>` (파일명이 폴더명으로 시작하면 중복 제거).

## 화면 흐름

```
/  ──▶ /party ──┬──▶ /single ──▶ /single/battle   (선출 3마리, 1:1)
                └──▶ /double ──▶ /double/battle   (선출 4마리, 2:2, 광역기 0.75배)
/stats                                           (포켓몬 성능표)
/vs                                              (1:1 계산기)
/tune                                            (세부조정: 내 포켓몬 ↔ 사용률 상위 100)
/teams                                           (상위 유저 파티)
/dex                                             (포켓몬 도감)
/patch                                           (패치 내역: 레귤레이션별 변경)
/guide                                           (도움말: 인게임 배틀 규칙)
/help  /about  /contact                          (/help = 상단바 "사용 방법")
```

| 라우트 | 컴포넌트 | 내용 |
|---|---|---|
| `/` | pages/index.vue | 모드 카드, 현재 레귤레이션, 파티 진행도 |
| `/party` | pages/party.vue → TeamSlotEditor ×6 | 포켓몬/성별(TeamGenderToggle, 둘 다 가능한 종만 ♂/♀)/특성/도구/성격/능력P/기술, 실능치·HP 배수·내구·결정력, 결정력 미리보기 조건, "통계 추천" 버튼(사용률 통계가 있는 포켓몬). 위쪽 "스크린샷으로 입력" = TeamPartyRecog: 게임의 박스 → 파티 요약 화면 "능력" 탭(종·성별·특성·도구·기술)·"스테이터스" 탭(실능치·능력 포인트) 스크린샷 → 6마리, 성격은 실능치로 역산, 확인 후 6칸 덮어쓰기 |
| `/single`, `/double` | BattleEntryView(mode) | 위 단계 표시(상대 입력 → 선출 → 배틀 시작), 왼쪽 내 파티(기본 한 줄, 눌러서 선출), 가운데 데미지 표(방향 탭 · 계산 조건 버튼 · 자세히), 오른쪽 상대 6마리 입력(기본 이름 줄만 = SlotEditor brief, 포켓몬을 고르면 자동 배치 + "자동 배치" 버튼 + "스크린샷 인식" = BattleScreenRecog: 게임 선출 화면 스크린샷 붙여넣기·끌어 놓기·파일·화면 공유 → 상대 6마리·성별 인식, 후보를 눌러 고친 뒤 적용 / 내 쪽은 저장한 파티와 다른 점만 표시) |
| `/single/battle`, `/double/battle` | BattleView(mode) | 필드 포켓몬 패널(상태·랭크 고치기는 접힘), 필드 상태(켜진 것만, "바꾸기"), 행동 입력·턴 적용, 예상 흐름, 가운데 아래 탭(예상 데미지 / 상대 기술 / 스피드 구간 / 배분 추정). 위쪽 "스크린샷"(싱글만) = BattleRecog: 배틀 중 화면 스크린샷 → 양쪽 필드 포켓몬·메가진화·HP 를 읽어 다른 점을 보여 주고 적용. "실시간 인식"(싱글, PC 브라우저) = 공유한 창을 계속 읽어 자동 적용(`useLiveRecog`), 켜져 있으면 위쪽에 상태 줄 BattleLiveBar. "작은 창"(싱글, PC 크롬·엣지) = 게임 위에 띄우는 항상 위 창(`useMiniWindow`, 내용 BattleMiniView): 양쪽 HP·선후공·주는/받는 데미지, 확정/난수 N타는 지금 남은 HP 기준 |
| `/stats` | pages/stats.vue → PerfBulkTable / PerfPowerTable / PerfSpeedTable | 포켓몬 성능표. 검색, 탭은 `?tab=bulk|power|speed` |
| `/usage` | pages/usage.vue → UsageMonDetail | 사용률 통계 (헤더 "통계"). Smogon 월별 통계를 **시즌(= 레귤레이션, 달 합산)별 / 월별** 순위표로: 순위·순위 변동(시즌 = 직전 시즌, 월 = 같은 레귤레이션의 직전 달, 첫 달은 직전 시즌)·채용률·사용 수, 검색. 툴바 1줄 = 시즌별/월별 · 싱글/더블 · 검색, 2줄 = 기간 칩. 싱글/더블은 `useUsageKind` 공유. `?mode=season|month&reg=&period=&id=`, 기본 = 현재 레귤레이션 시즌 / 가장 최근 달. 데이터 `useUsageStats` (`public/data/stats/`), 계산 utils/usageStats.ts. 상세 아래 **대면** 칸(UsageMatchupList): 상대하기 어려운/쉬운 상대(물러난 비율 높은/낮은 순, `rankedMatchups`) + 상대를 골라 양쪽 기록 비교(UsageMatchupLine) |
| `/teams` | pages/teams.vue → TeamsTeamCard | 상위 유저 파티 (헤더 "상위 파티"). 맨 위 출처 탭(Showdown / 포켓몬 챔피언스, 자료 없는 출처는 "준비 중"으로 비활성) → 출처별 상위 플레이어 파티, 기준 = 레이팅 이상 / 순위 TOP N(Showdown = 래더 순위, 포챔스 = 시즌 최종 순위), 레귤레이션 칩(포챔스는 그 안의 시즌 칩 `?s=`, 기본 = 가장 최근), 싱글/더블(`useUsageKind`), 포켓몬 검색, 30개씩 더 보기. `?src=&reg=&s=&by=rating|rank&v=`. 카드(TeamCard `source`)는 배틀 기록 칸(플레이어·전적·리플레이·선출·기술)이 있는 출처만 그 칸을 보이고, 순위·레이팅·모름 설명은 출처별 i18n `topTeams.src.<출처>.*`. 데이터 `useTopTeams` (`public/data/teams/`), 고르기 utils/topTeams.ts. "내 파티로 가져오기" = 통계 배치 + 드러난 도구·특성·기술 → /party |
| `/vs` | pages/vs.vue → VsMonPanel ×2 / VsResultCard ×2 | 1:1 계산기. 양쪽 포켓몬·특성(그 포켓몬 것만)·도구·성격·능력P·랭크·HP·상태이상·진영 상태 + 기술 1개(배우는 공격 기술만, 통계에 있는 기술은 채용률 순으로 맨 위 + 비율 표시 — MovePicker `usage`). 사용률 통계로 많이 쓴 특성(여러 개일 때)·배분 상위 3개(누르면 적용, VsUsageHints). 결과 아래 두 포켓몬(지금 폼)의 대면 통계(현재 레귤레이션 시즌, UsageMatchupLine) → 서로에게 주는 데미지·난수·KO·행동 순서. 공용 날씨·필드·공간·싱글/더블. 넓은 화면은 3열, 좁으면 결과 → 포켓몬 → 공용 상태 순 |
| `/tune` | pages/tune.vue | 세부조정. 왼쪽 = 내 포켓몬 하나(TeamSlotEditor `usage-hints` = 특성·도구·성격·기술 목록에 사용률 표시·많이 쓴 순, "파티에서 불러오기" 칩 + "파티 N번에 반영"), 오른쪽 = 현재 레귤레이션 사용률 상위 100마리(통계 자동 배치 = 가장 많이 쓴 배치, 출전 가능한 것만)와 견준 표. 탭 `?tab=attack|defense|speed|rank`: 결정력 조정(attack) = 내 공격기 → 상대(칸마다 확정/난수 N타), 내구 조정(defense) = 상대 주력기(채용률 33% 이상 공격기) → 나, 스피드 조정(speed, TuneSpeedList) = 상대 + 나를 실전 스피드 순(또는 사용률 순)으로, 요약 칩 = 상대가 먼저/동속/내가 먼저 수(누르면 그것만), 결정력·내구 순(TuneRankList) = 상대 + 나를 한 목록에 결정력(물리+특수/물리/특수, 상대 = 주력기·나 = 내 공격기 중 가장 높은 것) / 물리내구 / 특수내구 순으로, 줄마다 투자 단계 범위 막대(결정력 = 그 능력치 SP 0 / 32 / 32+↑성격, 내구 = 성능표와 같은 H0 / H32 / H32+B(D)32 / +↑성격, 지금 도구의 돌격조끼·휘석 1.5배 포함) + 지금 배치 점 + 내 지금 값 세로선, 맨 왼쪽 칸 = 지금 내 배치 기준 실제 결과(결정력 = 그 기술 → 나, 내구 = 내 기술 중 가장 잘 잡는 것 → 상대, %·확정/난수 N타), "실질 (타입 상성 반영)" 칩(`state.rankEffective`, 기본 켬, 끄면 상성 없는 값·결정력 기술은 결정력 최고)을 켜면 상대 값은 타입 상성까지 넣은 실질 값(결정력 = 나를 가장 아프게 때리는 주력기 × 나에게 들어가는 배율, 내구 = 내 기술 중 가장 잘 잡는 것의 상성·결정력으로 내 기준 기술(그 쪽으로 받는 결정력 최고 기술) 기준 환산), 구분선(정렬 값으로 가상의 위력 100 공격을 계산해 확1·난1·확2·난2·3~4타·그 이상 그룹 머리줄, 위에서 아래로 약해지는 방향으로만 — `neutralKoBucket`·`dividerStarts`), 정렬 = 지금 배치(기본)·최대·최소·사용률 (계산 조건의 날씨·랭크·상태이상 반영, 원더룸이면 방어↔특방). 요약 칩 = 상대마다 가장 강한 칸 기준 확1·난1·확2·난2·3~4타·4타 초과 수(누르면 그것만), 사용률 순/결과 순 정렬, 검색, 싱글/더블(`useUsageKind`, 더블은 광역기 0.75배). 계산 조건(접힘) = 날씨·필드·공간(트릭룸·매직룸·원더룸·중력, 트릭룸은 스피드 색에만) + 진영별 벽·순풍·랭크(공격·방어·특공·특방·스피드)·상태이상(TuneRankStatus, 상대 쪽은 상대 전원에게, 타입·특성으로 걸릴 수 없으면 무시). 계산 조건 아래 "변화"(TuneChangeList, 스피드 탭 제외) = 기준 배분(`state.base`, 포켓몬을 고르거나 불러온 때, "지금을 기준으로" 로 다시 잡음) → 지금 능력P·성격에서 확정/난수 N타가 바뀐 칸 목록(내구·결정력 둘 다, 확률만 달라진 것은 제외, 유리해지면 초록·불리해지면 빨강). 상대마다 "조정" 버튼 = TuneOppEditor 다이얼로그(VS 처럼 특성·도구·성격·능력P·기술·메가 + 이 상대만의 랭크·상태이상, "통계 배치로 되돌리기"), 조정한 상대의 내구 계산 기술은 그 슬롯의 공격기(처음엔 주력기). 스피드 조정 탭의 실전 스피드 칸(TuneSpeedBadge, 이 탭에서 연 조정 다이얼로그 제목 옆에도, `tuneSpeed` = 스피드 랭크·스카프·검은철구(매직룸이면 무효)·날씨/필드 특성·속보·순풍·마비): 상대가 먼저 움직이면 `--speed-faster`, 늦게면 `--speed-slower` 색(`moveOrderSign`, 트릭룸이면 느린 쪽이 먼저라 뒤집힘), 그 탭의 색 줄에서 색을 직접 고름(`state.speedColors`, null = 테마 기본색). 레이아웃 = 왼쪽 1 : 오른쪽 2. 내구 탭은 나에게 무효인 주력기를 빼고(칸 아래 "무효: …"), 어떤 배분·성격(HP 32 + 방어/특방 32 + ↑성격, `MAX_BULK`)으로도 확정 1타인 주력기가 있는 상대("조정 무의미")와 받을 주력기가 없는 상대는 집계·표에서 빼서 아래에 따로. 상태·계산 `useTune`, 분류 utils/tune.ts |
| `/dex` | pages/dex.vue → DexDetail / DexMoves / DexMoveDetail / DexItemDetail | 포켓몬 도감. 목록은 성능표와 같음(usePerfList), `?id=`. 종족값·실능치(배분·성격·랭크)·스피드(도구)·내구·타입별 실질 내구(반감열매·특성), 배우는 기술 전부의 위력·명중·PP·우선도·결정력·사용률. 처음엔 통계 배분. 사용률(순위·채용률)·기술 채용률·통계 배분·배우는 포켓몬·채용한 포켓몬은 **시즌/월을 골라** 보는 통계(`useDexPeriod`, 세 탭 공유, 기본 = 현재 레귤레이션 시즌, DexPeriodSelect = 레귤레이션 칩 M-A·M-B·M-C + 그 레귤레이션의 시즌 전체/월 칩, DexPeriodLine). 포켓몬 상세 머리 오른쪽에 **순위·채용률 추이 그래프**(DexUsageTrend: 월별/시즌별, 위 = 채용률·아래 = 순위 두 칸이 x 축 공유, 데이터 `stats/trend-{kind}.json`, 점을 누르면 그 기간 선택). 포켓몬·기술·도구 상세에 **패치 이력**(DexPatchHistory: 레귤레이션별 추가·제외, 종족값, 습득 기술 ±, 배우는 기술 수치 변경 / 기술 수치·배우는 포켓몬 ± / 도구 추가·제외 — `usePatchHistory` + utils/regulationData.ts `monHistory/moveHistory/itemHistory`). 계산 utils/dex.ts. 왼쪽 위 탭(포켓몬 / 기술 / 도구). **기술 탭**(`?tab=moves&move=`, DexMoveDetail): 출전 가능 포켓몬이 배우는 기술 목록(이름 검색·타입·분류 거르기) → 위력·명중·PP·우선도·대상·성질(접촉 등, 툴팁에 반응 특성·도구)·설명·부가효과·배우는 포켓몬(사용률 통계의 채용률 순, 누르면 포켓몬 탭). 포켓몬 기술표의 기술 이름을 누르면 기술 탭으로. 문구 utils/moveInfo.ts. **도구 탭**(`?tab=items&item=`, DexItemDetail): 현재 레귤레이션 도구(이름 검색·분류 거르기 — utils/itemInfo.ts) → 분류·상점 가격(VP)·설명·메가진화 대상·채용한 포켓몬(시즌·월을 골라 그 기간 통계 `public/data/stats/` 의 도구 비율 순, 기본 = 현재 레귤레이션 시즌, 싱글/더블은 useUsageKind) |
| `/guide` | pages/guide.vue | 도움말(인게임 규칙): 능력치 기초·자속·타입 상성(상성표·타입 조합 배율은 `types.chart` 로 그림)·타입별 특징(무효 타입은 상성표에서, 문구 `guide.typeNote.<type>`, 날씨·필드·공간 효과 `guide.typeField.<type>`)·상태이상(챔피언스 수치)·날씨·필드·급소·랭크·행동 순서·데미지·더블·메가진화. 섹션은 네 묶음(기초 / 포켓몬의 상태 / 날씨·필드 / 배틀 진행)이고 목차도 같은 묶음, 좁은 화면(700px 이하)은 목차가 선택 칸. 문구는 i18n `guide.sec.<id>.items` = `{ h, p[] }` 배열 (`useDocText`). 기술·특성·도구 이름은 직접 쓰지 말고 토큰(`[m:taunt]`)으로 — `tests/guide.test.ts` 가 세 언어의 구조와 id 를 확인. 랭크 배율·우선도 표는 계산값 |
| `/patch` | pages/patch.vue | 패치 내역. 레귤레이션마다 직전 대비 출전 포켓몬·메가·도구·기술 수치·습득 기술·종족값 변경 (utils/regulationData.ts `diffRegulations`), 최신이 위. 비교 결과는 `usePatchHistory`(레귤레이션 데이터마다 한 번, 도감 패치 이력과 공유). 첫 레귤레이션(개막)은 `openingDiff`(빈 레귤레이션과 비교)로 처음 나온 것 전부. 포켓몬은 도감 번호 순(추가·제외는 세대별, `groupByGeneration`), 포켓몬·기술·도구를 누르면 도감 해당 탭으로. "이 레귤레이션으로 보기" = 상단 선택 변경 |

## composables

| 이름 | 역할 |
|---|---|
| `useGameData()` | `public/data` 로드(1회). `data` = 고른 레귤레이션의 patch 를 덮어쓴 데이터(AppHeader 가 `useRegulation().active` 를 보고 `setRegulation`), `dataFor(reg)` = 다른 레귤레이션 데이터(패치 내역), 현재 언어 이름/설명 로드, `name/text/pokemon/move/learnset/megaFor/pokemonSprite/itemSprite/options`. 사용률 통계는 출처 목록 `usageMeta(kind)` + 표 `usageTable(kind, reg)`(없으면 받기 시작, 받으면 다시 계산) / `loadUsage` |
| `useRegulation()` | 레귤레이션 목록, 현재 시각 자동 선택/수동 선택, `isAllowed(id)`, `selectableSpecies` |
| `useTeam(side)` | `'mine' | 'opp'` 6슬롯 (`TeamSlot`), 완성 여부 `isComplete`(6마리·기술 1개 이상·내 파티는 성별까지, 성별 미선택 슬롯 `missingGender`), 메가 미리보기 토글(`megaOn`), 배틀 폼 토글(`altOn`, null = 기본값). localStorage `pch-team-mine-v2` / `pch-team-opp-v2` 자동 저장. `migrateLegacyTeam()` 은 예전 한글 저장분 이전 |
| `useEntry(mode)` | 선출 순서(내 파티 인덱스 배열), 싱글 3 / 더블 4 |
| `useTeamCalc()` | 슬롯 → `ResolvedSlot`(메가 폼·실능치·특성), `combatant()`, 데미지 표 칸 `cell()`, 결정력 `power()`, 연속기 타수 `hits()` |
| `useUsageStats()` | 통계 화면 전용: `public/data/stats/` 의 `index()` / `trend(kind)` / `table(kind, meta)` / `vs(kind, meta)`(대면) — 반응형 조회(없으면 받기 시작하고 undefined, 실패 null), 같은 파일 중복 요청 없음 |
| `useTopTeams(kind)` | 상위 파티 화면: `public/data/teams/` 의 `index()` / `file(source, reg)` (반응형 조회, 실패 null), `toSlots(team)` = 내 파티 6칸 (통계 배치 + `withRevealed`) |
| `useDexPeriod()` | 도감 사용률 통계 기간(시즌/월) 공유 상태 `useState('dex-period')` + 고른 기간 순위표(`useUsageStats`)·포켓몬별 `{ rank, mon }`, 칩용 `monthsOf/select/selectReg/monthShort` |
| `usePatchHistory()` | 레귤레이션마다 직전과의 diff 목록 `entries`(오래된 것부터, 레귤레이션 데이터 객체별 캐시) + 바뀐 값 표시 `moveValue/pokemonLabel/pokemonValue` (패치 내역 화면·도감 패치 이력) |
| `useUsageKind()` | 사용률 통계 종류(싱글/더블) 선택, localStorage `pch_usage_kind`. 첫 화면·도감·파티 화면이 공유 (`TeamUsageKindToggle`) |
| `useUsageSource()` / `useUsageLabel()` | 사용률 통계 **출처**(포챔스 = 기본 / Smogon) 선택, localStorage `pch_usage_source`, 앱 전체 공유 (`TeamUsageSourceToggle` — 통계·도감·첫 화면·파티·VS). `useGameData().usageMeta/usageTable/loadUsage` 와 `useUsageStats()` 가 출처를 따로 안 주면 이 값으로 경로를 고름(`usage/champions/`, `stats/champions/`). 포챔스는 채용률·사용 수·대면이 없어 그 칸을 숨기고, 추천 계산은 `usageScore`(순위)·`mateScore`(동료 순서) 로 대신 (utils/autoSet.ts). `useUsageLabel` = 출처별 자료 시점(`basis`: '2026-11' / 'M9 시즌 12/07')·많이 쓴 정도(`amount`: 사용 N회 / N위)·기간 이름 |
| `useAutoSet(kind?)` | 상대 포켓몬 자동 배치: 현재 레귤레이션의 싱글/더블 사용률 통계(`public/data/usage/`, `usageSet`, kind 생략 시 `useUsageKind`)가 있으면 우선, 없으면 `utils/autoSet.ts` 규칙. 슬롯에 적용(`apply`, 같은 파티 도구 중복 피함). 표는 따로 받으므로 자동 배치 전에 `ready()` 를 기다린다 |
| `useScreenRecog()` | 화면 인식의 브라우저 쪽: 이미지 디코딩(높이 480px 로 줄여 매칭, OCR 은 원본), 후보 스프라이트(현재 레귤레이션에서 고를 수 있는 포켓몬, 메가 제외)를 크기별로 줄인 캐시, tesseract.js OCR 워커(언어별, 동적 import), 화면 공유 스트림(한 번 허락하면 공유 중지까지 재사용). `recognize(blob, ocrLang)` → `result`(상대 먼저, 내 쪽 글자 인식은 이어서). `recognizeBattle(blob, { opp, mine })` = 배틀 화면 이름표(후보 = 그 진영 파티 + 메가 폼) → 폼·HP(바 + 숫자 OCR, 영어 숫자 전용 워커). `recognizeSummary(blob, ocrLang, onProgress)` = 파티 요약 화면 카드 6장의 글자(흰 글자 전처리, 숫자는 숫자 전용 워커) → `SummaryRead`. `grabFrame()` = 공유 화면의 지금 프레임. 계산은 `utils/screenRecog.ts` |
| `useRecogApply(b)` | 배틀 화면 인식 결과 ↔ 배틀 상태: 후보 폼(`inputs`), 다른 점(`diffOf`), 적용(`applyDiffs`). BattleRecog 와 실시간 인식이 같이 씀 |
| `useMiniWindow()` | 항상 위 작은 창 (Document Picture-in-Picture). 내용은 부르는 쪽이 `<Teleport :to="win.document.body">` 로 넣고, 스타일·테마는 이 페이지에서 복사해 따라감. `restAwake(ms)` = 원래 탭이 가려져도 작은 창의 타이머로 깨어나는 대기 (실시간 인식 간격) |
| `useLiveRecog(b)` | 실시간 인식(싱글): 약 0.7초마다 공유 화면 한 프레임(`liveFrame`) → 두 프레임 연속 같은 값이면 적용. 처음 맞춘 포켓몬 = 선두, 그 뒤 바뀌면 교체(되돌리기 기록). HP 만 바뀐 것은 기록을 남기지 않음 |
| `useVs()` | VS 화면 상태(localStorage `pch-vs-v1` 자동 저장), 포켓몬 변경·좌우 교체·초기화, 양방향 결과 `leftToRight` / `rightToLeft`, 행동 순서 `speed`. 상태 형식·필드 변환·순서 계산은 `utils/vs.ts` |
| `useTune()` | 세부조정 화면: 내 포켓몬·계산 조건·조정한 상대 `overrides`(localStorage `pch-tune-v1`, 파티 슬롯 불러오기 `load`·반영 `saveBack`, 상대 조정 `editOpp`/`resetOpp`), 상대 목록 `opps`(사용률 상위 `TUNE_TOP_N`, `useAutoSet().build` 통계 배치 + 주력기 `mainMoves`), 실전 스피드 `mySpeed`(나)·`oppSpeed(opp)`(상대), 칸 `rows`(공격 = 내 기술 → 상대, 내구 = 상대 주력기 → 나, `useTeamCalc().cell`), 결정력·내구 순위 `ranking`(상대 + 나, 단계값 utils/tune.ts `powerStepStats`·`bulkSteps`, 실제 결과 `vs`), 구분선 분류 `neutralKo`, 기준 배분 대비 바뀐 칸 `changes`·기준 다시 잡기 `resetBase` |
| `useBattle(mode)` | 배틀 상태 머신. `useState('battle-{mode}')` 에 저장(화면 이동해도 유지, 선출/상대 구성이 바뀌면 자동 초기화). localStorage `pch-battle-{mode}` 에 자동 저장(`useBattleSave`, 변환·검증은 `utils/battleSave.ts`, 되돌리기 기록은 최근 10단계)해 새로고침해도 이어짐, 선출은 `pch-entry-{mode}`. 화면에서 눌러 교체하는 것은 `sendOutByHand`(되돌리기 기록을 남김). 구현은 `composables/battle/*` 를 조립, 타입·상수는 `utils/battleState.ts` |
| `useBattleAnalysis(b)` | 행동 순서, 스피드 구간(`speedBands`), 시나리오 데미지, ①②③ 흐름, 연속기 자멸 위험, 상태이상 예고. 문구는 `{key, params}` |
| `useRecommend(b)` | 추천 플레이 (싱글 + 더블 근사 `doubles`): 배틀 상태로 내 선택지(기술·교체) × 상대 기술 이득표 재료를 만들어 `utils/recommend.ts` 로 순위. `enabled` 가 켜졌을 때만 계산. 쓰러져 교체할 차례면 대기 포켓몬 비교. 가중치는 `useRecWeights()` (`useState` + localStorage `pch_rec_weights`), 상대 비중 조정은 `useRecOppPrefs()` (배틀별 `useState`). 1턴은 `computed`, 2·3턴·더블은 generator 를 40ms 씩 나눠 이어서 (`pending`) |
| `useRecLabels(b)` | 추천 화면 문구 (내/상대 선택지 이름) — RecommendPanel · RecommendDoubles · RecommendLog 공용 |
| `usePickRecommend(mode)` | 선출 화면: 내 파티 × 상대 파티 1:1 맞대결 값 + 사용률 비중 → `utils/pickRecommend.ts` 로 선출 조합·선두 |
| `useOppEstimate(b)` | 상대 배분 추정: 저장된 관측(주고받은 데미지)마다 그 시점 상태로 다시 계산해 내구·공격·도구 후보 범위를 좁힌다 |
| `usePerfList()` | 성능표 대상 (레귤레이션 출전 가능 + 메가, 계산 폼, "신규"), 이름 검색. 계산용 데이터는 `toRaw` 로 넘김(반응형 추적 비용) |
| `useIncremental(list)` | 긴 목록을 조금씩 그리기 (끝 요소가 화면 근처에 오면 더) |
| `useLazyField()` | 입력칸을 처음엔 `UiLazyField`(겉모습만 같은 정적 마크업)로 그리고, 누르거나 포커스하면 진짜 v-autocomplete/v-select 로 바꿔 포커스·목록 열기. 종/도구/성격/기술 피커가 사용 |
| `useLine()` | 위 문구를 현재 언어로 렌더링 (`@키` / `@키|이름` 파라미터 번역) |
| `useViewPrefs()` | 선출·배틀에서 접어 두는 정보의 보기 설정 (`damageDetail` 데미지 칸 자세히, `scenarioSplit` 예상 데미지 배분별). localStorage `pch_view` |
| `useDocText()` | 도움말·사용 방법·소개 문구 읽기: `entries(key)` = `{ h, p[] }` 항목 목록, `lines(key)` = 짧은 줄 목록 |
| `useThemeMode()` | 테마 선택값 `'light' | 'dark' | 'system'` (적용·저장은 plugins/theme.client.ts) |
| `useFitLayout()` | 넓은 화면 한 화면 배치 여부 (`(min-width: 1400px) and (min-height: 700px)`). 배틀 화면의 패널 재배치·표 탭, 파티 6장 한 줄에 사용 |

## 배틀 상태 (useBattle)

파일 구성 — 아래 층은 위 층을 부르지 않는다 (각 `createX(b)` 가 아래 층 결과를 받아 필요한 함수를 꺼내 쓴다):

| 파일 | 내용 |
|---|---|
| `utils/battleState.ts` | 타입(`MonState`·`ActionState`·`BattleState` 등)과 상수(특수 상태 지속 턴, 교체기 목록 등). 컴포넌트·테스트도 여기서 import |
| `battle/core.ts` | 읽기: 로스터 → 슬롯, 상대 도구·특성·배분 규칙, 실능치(`resolveAt`), `fieldFor`·`combatantOf`, 상태이상 면역, 대타, 되돌리기 스냅샷 |
| `battle/order.ts` | 스피드·우선도·행동 순서(`turnOrder`)·맞는 포켓몬(`hitTarget`)·공격 보정(`actionOpts`)·이번 턴 앞선 효과(`turnStateBefore`)·상대 스피드 구간·선후공 판정 |
| `battle/queries.ts` | 교체 후보·쓰러진 뒤 교체·배틀 결과, 흡수 후 HP 입력, 잠듦·앙코르·PP, 입력 검증, 확률 효과 선택지, 교체 가능 여부 |
| `battle/field.ts` | 날씨·필드·공간·벽·설치기 바꾸기 |
| `battle/hp.ts` | 랭크 변화(반응 특성·하양허브), HP 증감·회복 열매, 턴 끝 회복·데미지, 흡수, 상태이상·졸음, PP 소모 |
| `battle/entry.ts` | 내보내기·설치기·변신·위협·등장 특성, 동시 등장 묶음, 상대 도구·특성 확정 |
| `battle/moves.ts` | 기술 효과 자동 반영, 기술의 HP 효과, 맞은 직후(도구·특성), 공격한 쪽 HP 변화, 배분 추정 관측 기록 |
| `battle/turn.ts` | `executeTurn`·되돌리기 |
| `useBattle.ts` | 조립 + 초기화·화면에서 직접 고치는 setter + 반환 API |

- 로스터: 내 쪽 = 선출 순서, 상대 = 상대 파티 6마리. 필드 칸 `active[N]` 이 로스터 인덱스를 가리킨다.
- 포켓몬별 `MonState`: `hp`(내 쪽 실수치 / 상대 %), `megaOn`, `megaUsed`, `status`, `toxicTurn`, `volatiles{키:경과턴}`, `boosts`,
  `transform`(변신 대상), `timesHit`(분노의주먹), 상대만 `obs`(배분 추정 관측) · `speedSp`(선후공으로 좁힌 스피드 SP 구간)
- 진영별: 해저드(`hazards`), 벽/순풍 등(`screens`), 확인된 상대(`revealed`)
- 전역: 날씨(원시 날씨는 `permanent` + 원인 포켓몬), 필드, 공간(트릭룸 등), 페어리록, 턴, 관찰한 선후공, 분석 대상 칸(`focus`)
- 동시 등장 묶음 `entry`(선두·쓰러진 뒤 교체, 다음 턴 적용 전까지 발동 순서 수정 가능) + `entryObs`(관찰한 등장 특성 순서),
  쓰러진 뒤 교체 `pendingReplace` / `replaceFainted` (components/battle/ReplacePanel.vue, EntryOrder.vue)
- `executeTurn()`: 교체(양쪽이면 등장 특성 스피드 순) → 메가진화(모두) → 행동 순서(`turnOrder`: 우선도 → 관찰한 선후공 / 스피드)대로 기술
  (관측 기록 → 벽 깨기 → 효과 자동 반영 → 변신 → 입력한 데미지) → 원시 날씨 원인 기절 체크 → 이번 턴 상태이상
  → 턴 종료 상태이상 데미지·특수상태 경과 → 날씨/필드/공간/벽 경과 → 입력 초기화. 실행 전 스냅샷(최대 30) 저장.

## 스타일

- 디자인 토큰과 공통 클래스는 `assets/css/main.css` (`.panel`, `.btn`, `.chip`, `.tab-btn`, `.type-badge`, `--t-{type}` 타입 색, `--mine`/`--opp`)
- 테마: `:root` = 밤, `:root[data-theme='light']` = 낮. **컴포넌트에서 색을 직접 쓰지 말고 토큰을 쓴다**
  (`--well` 오목한 칸, `--field-bg`/`--field-border` 입력칸, `--hover`, `--faint`, `--line-soft`, `--accent-text` 강조 글자, `--mega` 등).
  타입·상태이상 배지처럼 테마와 무관한 색만 예외. Vuetify 테마는 `champions`(밤) / `championsLight`(낮)
- **색 사용 원칙**: 색은 의미가 있을 때만. 타입 배지, 성격 ↑(빨강)/↓(파랑), 내 쪽(청록)/상대(주황), 상태이상, 치명 데미지·확정 1타(빨강),
  선택·활성(청록), 주요 버튼(노랑). 그 외(카드 테두리, 종족값 막대, 물리/특수 배지, 결정력·우선도 수치, 턴 표시, 메가 스위치)는 중립색.
  같은 정보를 색으로 두 번 표시하지 않는다 (예: 기술 칸의 타입 점 + 타입 배지)
- PC 한 화면 배치: 폭 1400px 이상이면 `html { zoom: var(--ui-zoom) }`(0.9). 높이 700px 이상 + 페이지 `definePageMeta({ fit: true })`
  (파티·선출·배틀)이면 페이지를 화면 높이에 고정하고 `.fit-scroll` 열이 각자 스크롤. zoom 안에서 높이는 `100vh / --ui-zoom`
- Vuetify 4 의 v-autocomplete `#item` 슬롯은 `item` 이 원본 객체다 (`item.raw` 없음)
- **화면 전환 속도**: Vuetify 컴포넌트는 하나가 컴포넌트 수십 개라서 목록·카드마다 반복하면 전환이 수백 ms 느려진다.
  입력칸은 `useLazyField` + `UiLazyField`, 툴팁은 `UiLazyTooltip`(처음 마우스를 올릴 때 생성, 툴팁 띄울 요소의 자식으로 둔다)을 쓴다.
  v-tooltip 을 직접 쓰면 Vuetify 4.1 은 열지 않아도 마운트 직후 내용을 만들어 두므로 내용은 `#default="{ isActive }"` + `v-if="isActive.value"` 로.
  페이지 이동 중에는 `UiPageLoading` 오버레이가 80ms 뒤 나타난다 (`plugins/page-loading.client.ts` 가 그려질 때까지 이동을 미룸.
  새 페이지를 만드는 동안 메인 스레드가 막히므로 오버레이 애니메이션은 opacity·transform 만 — 컴포지터에서 돌아감).
  게임 데이터(`useGameData().data`, 이름표)는 `markRaw` — 바뀌지 않는 큰 JSON 을 깊은 반응형으로 만들지 않는다
- 폰트 Rubik(숫자/제목) + Noto Sans KR/JP
- 아이콘: Vuetify `mdi-svg` (아이콘 폰트·CDN 없음). 직접 쓸 때는 `@mdi/js` 에서 경로를 import (`:prepend-inner-icon="mdiMagnify"`), 문자열 `mdi-xxx` 는 안 됨
