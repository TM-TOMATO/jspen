# 모듈 재구성 설계: 기본 블록 + 조합

> 상태: 1~3단계 구현됨 (2026-11-29, 브랜치 `claude/module-primitives`). 결과와 계획과 달라진 점은 **10절**.
> 기준 코드: 원본 체크아웃 `claude/no-code-actions` 브랜치의 작업 사본 (모듈 67개, `action_rules` 포함).
> 그 미커밋 작업을 이 브랜치의 첫 커밋(`b00582e`)으로 옮겨 그 위에서 구현했다.

## 1. 목표

1. **스크립트가 필요 없게 한다.** 지금 `사용자 스크립트 (JS)`(유일한 `advanced` 모듈)로만 되는 일을 블록으로 만들 수 있게 한다. 스크립트는 없애지 않고 비상구로 남긴다.
2. **기본 블록을 바탕에 두고, 복잡한 기능은 그 조합으로 만든다.** 지금처럼 기능 하나에 모듈 하나를 두는 대신 소수의 기본 블록을 두고, 기존의 좁은 모듈은 기본 블록 조합에 이름을 붙인 **프리셋**으로 바꾼다.
3. **기존 `.jspen` 파일과 템플릿은 그대로 열리고 똑같이 움직인다.** 템플릿 픽셀 비교 테스트가 그 기준이다.

판단 기준이 된 사례: 휠 단계 전환 시제품(`scratch/wheel_steps_demo.jspen`). 실버 팰리스식 "휠 한 번에 장면 한 단계" 연출에서 단계 로직 25줄을 스크립트로 써야 했다. 6절에서 이것을 블록만으로 다시 짠다.

## 2. 지금 구조의 문제

코드에서 확인한 사실만 적는다.

### 2.1 "언제"를 정하는 방법이 다섯 갈래다

| 방식 | 쓰는 곳 | 고를 수 있는 것 |
|---|---|---|
| `condition` + `conditionMode` | 거의 모든 모듈 (`evaluateCondition`) | 항상, 호버, 클릭, 키, 신호, 트리거, 토글, 타임라인 구간 × 동안만/계속/켜기끄기/시간 |
| `fireOn` / `trigger` (`shouldFire`) | `global_variable`, `scene_transition`, `synth_sfx`, `audio_clip` | 클릭, 호버, 트리거, 신호 |
| `triggerEvent` | `screen_trigger` | 화면 진입/이탈, 마우스 진입/이동, 스크롤 도달, 클릭 |
| `startOn` / `playOn` / `switchOn` | `entrance_animation`, `count_up`, `typewriter`, `countdown`, `video_player`, `tabs_switch` | 모듈마다 다름 |
| 센서 모듈이 내는 신호 | `scroll_wheel`, `viewport_visibility`, `collision_detector`, `timer_interval` 등 | 신호 이름을 손으로 맞춰야 함 |

같은 "화면에 들어오면"이 `screen_trigger`, `viewport_visibility`, `entrance_animation.startOn` 세 곳에 따로 구현돼 있다. 반대로 휠, 화면 진입, 변수 비교는 `condition`에서 바로 고를 수 없어서 센서 모듈과 신호를 거쳐야 한다.

### 2.2 값을 읽는 방법이 모듈마다 다르다

`readInput`(마우스 X/Y/거리/속도, 시간, 스크롤, 스크롤 진행률, 변수, 소리, 이전 모듈 값)은 `value_remapper`와 `condition_branch`만 쓴다. 다음 모듈들은 같은 종류의 값을 각자 따로 읽는다.

- `scroll_progress`: 요소 기준 진행률
- `audio_reactive`: 소리 크기
- `property_binding`: 다른 스프라이트의 속성
- `mouse_position`: 부드럽게 만든 마우스
- `look_at`: 대상 방향 각도
- `hover_proximity`: 거리

그래서 "다른 스프라이트의 회전값을 받아 범위를 바꿔 내 투명도로" 같은 조합이 안 된다.

### 2.3 속성에 쓰는 방법이 세 가지다

- **절댓값 설정** (`setProp`): `value_remapper` absolute, `tween_interpolator`
- **원래 값에 더하기** (`applyFx` / `offsetProp`): 진동, 펄스, 흔들림 등 반복 모션. 멈출 때 `onStop`(유지/복귀/부드럽게 복귀)을 고를 수 있다.
- **모듈 고유 방식**: `scroll_progress` offset, `audio_reactive`, `follow_target` 등

또 쓸 수 있는 속성 목록(`x, y, rotation, scale, scaleX, scaleY, opacity, filter_*`)에 채우기 색과 글자가 없다. 색은 `rainbow_shift`와 `state_style`만, 글자는 `count_up`, `typewriter`, `countdown`, `show_var`만 바꿀 수 있다.

> 참고: 이 브랜치(옛 기준) HEAD에서는 `motion_wave`가 y를 절댓값으로 덮어써서 `value_remapper`와 함께 쓰면 매핑이 사라진다. 원본 작업 사본은 `applyFx`로 고쳐져 있다.

### 2.4 좁은 모듈이 많다

67개 중 28개가 "특정 입력 → 특정 가공 → 특정 출력"을 고정한 것이다(5절의 "프리셋"). 예를 들면:

- `blink_fade` = 시간 → 사인파 → 투명도
- `pulse_scale` = 시간 → 사인파 → 크기
- `rainbow_shift` = 시간 → 톱니파 → 색조
- `count_up` = 화면 진입 → 시간에 걸쳐 숫자 → 글자

조금만 다른 걸 원하면(예: 깜빡임을 색으로, 카운트업을 신호로 시작) 새 모듈이 필요해진다.

### 2.5 스크립트가 필요한 경우

시제품 컨트롤러와 동작 블록의 단계 목록을 대조하면, 블록으로 안 되는 것은 다음 다섯 가지다.

1. **입력 묶기:** 트랙패드가 한 번 쓸 때 보내는 휠 이벤트 수십 개를 한 번으로 세기
2. **변수 애니메이션:** 변수를 시간에 걸쳐 이징하며 바꾸기 (지금 `set_var`/`add_var`는 즉시 바뀜)
3. **변수를 목표로 쓰기:** "p를 step 값까지"처럼 목표가 다른 변수인 경우
4. **같을 때만 값 주기:** "step이 i이면 1, 아니면 0.3" (단계 점 표시)
5. **여러 스프라이트 일괄 처리:** 같은 규칙을 이름 패턴이나 레이어 단위로 적용

## 3. 기본 블록

기본 블록은 네 층이다. 모든 조합은 **언제 → 무엇을 읽어 → 어떻게 바꿔 → 어디에 쓴다**로 표현한다.

```
[이벤트] ──────────────► [동작 블록] ──► 속성 / 변수 / 신호 / 링크 / 소리
                              │
[값 소스] ─► [값 가공] ─► [값 연결] ──► 속성 / 변수
     ▲                                   │
     └──────────── 변수 ◄────────────────┘
```

### 3.1 이벤트 (언제)

하나의 형식 `{ on, ...옵션 }`으로 통일한다. 모든 모듈의 `condition`, `fireOn`, `trigger`, `triggerEvent`, `startOn`, `playOn`이 이 형식을 받는다.

| `on` | 옵션 | 지금 어디서 하는지 |
|---|---|---|
| `start` | | 미리보기·페이지 시작 |
| `click`, `double_click`, `long_press` | 대상 스프라이트 | `click_gesture`, `condition: on_click` |
| `hover_enter`, `hover_exit` | 반경(px) | `hover_proximity`, `on_hover` (나갈 때는 없음) |
| `press`, `release` | | `state_style` 내부 |
| `key_down`, `key_up` | 키 | `keyboard_trigger`, `key_press` |
| `wheel` | 방향(아래/위/둘 다), **제스처로 묶기**(켜면 연속 입력이 0.3초 끊길 때까지 한 번) | `scroll_wheel` (묶기 없음) **신규** |
| `swipe` | 방향, 최소 거리 | 없음 **신규** (모바일 단계 전환에 필요) |
| `view_enter`, `view_exit` | 보이는 비율, 한 번만 | `viewport_visibility`, `screen_trigger`, `entrance_animation` |
| `scroll_reach` | 위치 또는 진행률 | `screen_trigger` |
| `drag_start`, `drag_end`, `drop_on` | 대상 | `draggable` 일부 |
| `collide` | 대상 | `collision_detector` |
| `timer` | 간격, 횟수 | `timer_interval`, `step_sequencer` |
| `signal` | 신호 이름 | `on_signal` |
| `var_change`, `var_cross` | 변수, 비교, 기준값 | `condition_branch` (값 스택 전용) **확장** |
| `timeline` | 구간 | `timeline_active` |

`conditionMode`(동안만, 계속, 켜기/끄기, 시간 동안)는 그대로 둔다. 연속 동작 모듈에만 의미가 있다.

### 3.2 값 소스 (무엇을 읽나)

`readInput`을 이 목록으로 넓히고, 값을 읽는 모든 곳이 이것만 쓰게 한다.

| 소스 | 옵션 | 지금 |
|---|---|---|
| 마우스 X/Y | 문서 기준 / 이 스프라이트 기준(−1~1) | `readInput`, `mouse_position`, `mouse_tilt_3d` |
| 마우스 거리, 각도, 속도 | 대상 | `readInput` 일부, `look_at`, `hover_proximity` |
| 휠 누적 | 범위, 감도 | `scroll_wheel` |
| 스크롤 위치, 페이지 진행률, 요소 진행률 | | `readInput`, `scroll_progress` |
| 시간 | 시작 기준(문서 / 이벤트 이후) | `readInput` |
| 변수 | 이름 | `readInput` |
| 스프라이트 속성 | 대상, 속성 | `property_binding` |
| 소리 크기 | 마이크 / 문서 | `audio_reactive` |
| 드래그 위치 | | `draggable` |
| 이전 블록 값 | | 값 스택 (`ctx.value`) |

### 3.3 값 가공 (어떻게 바꿔)

순서대로 여러 개를 쌓을 수 있는 가공 단계다. 지금의 `math_calculate`, `node_math`, `node_merge`, `easing_presets`, `loop_mode`, `value_remapper` 범위 변환을 하나로 모은다.

| 가공 | 설명 | 대체하는 것 |
|---|---|---|
| 범위 바꾸기 | 입력 a~b → 출력 c~d, 범위 제한, 곡선(이징) | `value_remapper`, `easing_presets` |
| 계산 | 더하기, 곱하기, 나머지, 최소/최대, 반올림, 절댓값 | `math_calculate`, `node_math` |
| 부드럽게 따라가기 | 감속 / 스프링(강도, 감쇠) | `mouse_position.smoothFactor`, `follow_target`, `magnetic.smoothing` |
| 반복 파형 | 사인, 삼각, 사각, 톱니, 무작위(노이즈), 감쇠 진동 × 주기, 진폭, 위상 | `motion_wave`, `pulse_scale`, `blink_fade`, `rainbow_shift`, `shake_vibrate`, `random_wander`, `squash_stretch` |
| 계단 | n칸으로 나누기, 반복(wrap) | `step_sequencer`, `marquee_loop` |
| **같을 때만** | 값이 기준과 같으면 A, 아니면 B (또는 가까울수록 1) | 없음 **신규** |
| 섞기 | 다른 소스 값과 가중 평균 | `node_merge` |
| 지연·시차 | n초 늦게, 레이어 순서 × 시차 | `duration_delay`, `stagger_domino` |

### 3.4 출력

**값 연결 (Value Link)**: 소스 → 가공 단계들 → 대상에 쓰기. `value_remapper`를 넓힌 것이고, 새 핵심 모듈이다.

- **대상:** 이 스프라이트, 다른 스프라이트, **이름 패턴이나 레이어의 모든 스프라이트**(각자의 순서 번호를 값으로 쓸 수 있음), 변수
- **속성:** x, y, 회전, 크기, 가로/세로 배율, 투명도, 필터 전부, **채우기 색(두 색 사이 보간)**, **글자(숫자 서식 / 앞에서부터 n글자)**
- **쓰는 방식:** 정하기 / 원래 값에 더하기 / 원래 값에 곱하기. 더하기와 곱하기는 `applyFx` 경로를 써서 여러 블록이 겹쳐도 깨지지 않게 하고, 멈출 때 동작(`onStop`)을 모두 공통으로 갖는다.

**동작 블록 (`action_rules`)**: 이미 있는 것을 쓰고 단계를 추가한다.

| 추가 단계 | 설명 |
|---|---|
| `animate_var` | 변수를 목표값까지 n초 동안 이징하며 바꾸기. 목표는 숫자 또는 다른 변수 |
| `set_var` / `add_var` 확장 | 최소·최대로 범위 제한, 끝에서 처음으로 돌기 |
| `if_var` 확장 | 기준값 자리에 다른 변수, 아니면 실행할 단계(else) |
| `emit` 확장 | 신호 이름에 `{변수}` 넣기 (예: `step_{step}`) |
| `module_on` / `module_off` | 다른 모듈 켜기·끄기 (지금 `signal_relay`의 `toggle_active`) |
| `play` / `pause` | 영상, 오디오, 타임라인 |
| 대상 확장 | 움직이기·모양 단계의 대상에 "이름 패턴 / 레이어 전체" |

### 3.5 변수

- 지금은 문서 전체 변수만 있다. **스프라이트 범위 변수**(`self.이름`)를 추가해, 같은 프리셋을 여러 스프라이트에 붙여도 서로 섞이지 않게 한다.
- 변수 목록 패널: 이름, 현재 값(미리보기 중), 쓰는 곳과 읽는 곳. 노드 그래프의 V 연결과 같은 정보를 보여준다.

## 4. 조합 방식과 화면

- 한 스프라이트의 모듈 스택(위→아래 실행, `ctx.value`로 값 전달)은 그대로 둔다. 값 연결은 그 안에서 "가공 단계 목록"을 가진 하나의 모듈로 보인다. 동작 블록의 단계 목록 UI(`renderActionSteps`)와 같은 형태로 만든다.
- 노드 모드(Shift+Tab)에서는 값 연결의 소스, 가공, 대상이 각각 노드로 펼쳐 보이게 한다. 지금 노드 그래프의 계산·합치기 노드가 이 가공 단계에 해당한다.
- 모듈 추가 창은 **기본 블록** 탭(이벤트·값 연결·동작 블록·변수 등 소수)과 **프리셋** 탭(기존 이름들)으로 나눈다. 프리셋을 넣으면 인스펙터에 "블록으로 펼치기" 버튼이 있어, 같은 동작을 하는 기본 블록들로 바꿔 직접 고칠 수 있다.

## 5. 기존 모듈 67개의 처리

- **기본**: 기본 블록으로 남거나 기본 블록이 된다.
- **엔진**: 조합으로 만들기 어려운 고유 기능이라 그대로 둔다.
- **프리셋**: 기본 블록 조합으로 다시 구현하고 이름과 파라미터는 유지한다.
- **흡수**: 다른 블록의 옵션으로 들어간다.

| 모듈 | 처리 | 조합 / 메모 |
|---|---|---|
| `text_label` | 엔진 | 글자 그리기 |
| `hyperlink` | 엔진 | 클릭 링크는 HTML `<a>`로 내보내야 하므로 유지. 신호로 여는 경우는 `open_link` 단계 |
| `mouse_position` | 흡수 | 값 소스 "마우스" + 부드럽게 |
| `hover_proximity` | 프리셋 | 이벤트 `hover_enter/exit`(반경) + 크기 동작 |
| `click_gesture` | 흡수 | 이벤트 `click/double_click/long_press` |
| `draggable` | 엔진 | 끌기 처리. 이벤트 `drag_*`와 값 소스 "드래그 위치"를 내보냄 |
| `scroll_wheel` | 흡수 | 이벤트 `wheel` + 값 소스 "휠 누적" |
| `keyboard_trigger` | 프리셋 | 이벤트 `key_down` + `move_by` |
| `collision_detector` | 엔진 | 충돌 계산. 이벤트 `collide` |
| `viewport_visibility` | 흡수 | 이벤트 `view_enter/exit` |
| `timer_interval` | 흡수 | 이벤트 `timer` |
| `follow_target` | 프리셋 | 소스 "스프라이트 속성(대상 x,y)" + 부드럽게(감속/스프링) → x,y. 공전 모드는 파형 |
| `math_calculate` | 흡수 | 가공 "계산" |
| `screen_trigger` | 프리셋 | 이벤트 + 동작 블록 |
| `photoshop_filter` | 기본 | 정적 필터 설정. 펄스/반응 모드는 값 연결 프리셋으로 |
| `substance_mask` | 엔진 | |
| `look_at` | 프리셋 | 소스 "마우스 각도" → 회전 |
| `distance_rope` | 엔진 | 위치 제약 |
| `value_remapper` | 기본 | **값 연결**로 확장 (기존 파라미터 그대로 읽힘) |
| `signal_relay` | 프리셋 | 이벤트 `signal` + `wait` + `emit` / `module_on` |
| `toggle_switch` | 프리셋 | 이벤트 + `set_var` 0/1 전환 + `emit` |
| `counter_accumulator` | 프리셋 | 이벤트 + `add_var`(범위) + `show_var` |
| `node_merge`, `node_math` | 흡수 | 가공 "섞기", "계산" |
| `tween_interpolator` | 흡수 | 동작 블록 움직이기 단계 (`move_to`, `scale_to`, `fade_to`) |
| `path_follower` | 엔진 | 경로 계산. 진행률 입력을 값 연결로 받을 수 있게 |
| `mouse_tilt_3d` | 프리셋 | 마우스(스프라이트 기준) → 회전, 가로·세로 배율 |
| `particle_emitter` | 엔진 | |
| `motion_wave` | 프리셋 | 시간 → 파형 → 위치(더하기) |
| `pulse_scale` | 프리셋 | 시간 → 파형 → 크기(곱하기) |
| `shake_vibrate` | 프리셋 | 시간 → 무작위 파형(감쇠) → 위치(더하기) |
| `orbit_spin` | 프리셋 | 시간 → 계산 → 회전 / 파형(사인·코사인) → x,y |
| `wall_bounce` | 엔진 | `physics_body`와 합칠 후보 |
| `rainbow_shift` | 프리셋 | 시간 → 톱니파 → 색조 필터 |
| `marquee_loop` | 프리셋 | 시간 → 계산 → 계단(반복) → 위치 |
| `sticky_scroll` | 프리셋 | 스크롤 → 범위 바꾸기(제한) → y(더하기) |
| `blink_fade` | 프리셋 | 시간 → 파형 → 투명도 |
| `squash_stretch` | 프리셋 | 이벤트 후 시간 → 감쇠 진동 → 가로·세로 배율 |
| `random_wander` | 프리셋 | 시간 → 무작위 파형 → x, y, 회전 |
| `carousel`, `tabs_switch` | 엔진 (2단계 검토) | 위젯 동작이 많음. 내부를 변수 `index` + 같을 때만 + 투명도로 바꿀 수 있는지 2단계에서 판단 |
| `countdown` | 엔진 | 날짜 계산 |
| `video_player`, `audio_clip`, `synth_sfx` | 엔진 | 재생은 `play/pause/sound` 단계로도 제어 |
| `timeline_keyframes` | 엔진 | |
| `duration_delay`, `stagger_domino` | 흡수 | 가공 "지연·시차" |
| `step_sequencer` | 프리셋 | 이벤트 `timer` + `add_var`(돌기) + `emit step_{n}` |
| `easing_presets`, `loop_mode` | 흡수 | 범위 바꾸기의 곡선, 동작 블록 반복 |
| `scroll_progress` | 프리셋 | 소스 "스크롤 진행률" → 범위 바꾸기 → 속성 |
| `entrance_animation` | 프리셋 | 이벤트 `view_enter`(한 번) + 숨기기 → `fade_to`, `move_by` |
| `state_style` | 프리셋 | 이벤트 `hover_enter/exit`, `press/release` + `color_to`, `scale_to` |
| `count_up` | 프리셋 | 이벤트 + `animate_var` + 값 연결(변수 → 글자, 숫자 서식) |
| `typewriter` | 프리셋 | 이벤트 + `animate_var`(0→글자 수) + 값 연결(앞에서부터 n글자) |
| `magnetic` | 프리셋 | 마우스 거리 → 범위 바꾸기 → 부드럽게 → 위치(더하기) |
| `cursor_fx` | 엔진 | |
| `property_binding` | 흡수 | 값 연결, 소스 "스프라이트 속성" |
| `condition_branch` | 흡수 | 이벤트 `var_cross` + 동작 블록 `if_var` |
| `global_variable` | 기본 | 변수 선언·표시. 증감 동작은 동작 블록 |
| `physics_body` | 엔진 | |
| `audio_reactive` | 프리셋 | 소스 "소리" → 부드럽게 → 범위 바꾸기 → 속성 |
| `action_rules` | 기본 | 핵심 |
| `custom_script` | 비상구 | 고급 탭에 유지 |
| `form_submit` | 엔진 | |
| `scene_transition` | 프리셋 | 이벤트 + 페이드 + `go_to` / `open_link` |

| 처리 | 개수 |
|---|---:|
| 엔진 (그대로) | 19 |
| 기본 | 4 |
| 흡수 | 15 |
| 프리셋 | 28 |
| 비상구 | 1 |
| 합계 | 67 |

## 6. 검증: 휠 단계 전환을 블록만으로

시제품의 스크립트 25줄(`scratch/wheel_steps_demo.jspen`의 "단계 컨트롤러")을 위 블록으로 옮긴다.

| 스크립트가 하던 일 | 블록 |
|---|---|
| 휠 이벤트를 제스처 단위로 한 번만 받기 | 이벤트 `wheel`(아래, 제스처로 묶기) **G1** |
| 전환 중 입력 잠금 | 동작 블록 `retrigger: ignore` + 마지막 단계 `wait 1.0` (지금 있음) |
| 0~4 범위 안에서 단계 +1 / −1 | `if_var step < 4` → `add_var step +1` (지금 있음) / 범위 제한 옵션 **G2** |
| 진행값 p를 1초 동안 가감속으로 step까지 | `animate_var p → {step}, 1.0초, easeInOutCubic` **G3** |
| 단계 신호 `step_N` 보내기 | `emit step_{step}` **G4** (화면 연출이 p만 읽으면 없어도 됨) |
| 각 요소를 p 구간에 맞춰 바꾸기 | 값 연결: 변수 p → 범위 바꾸기 → 속성 (지금 `value_remapper`로 됨) |
| 오른쪽 점 5개 중 현재 단계만 밝게 | 값 연결: 변수 step → **같을 때만**(i이면 1, 아니면 0.3) → 투명도 **G5** |

완성 형태:

```
휠 수신판
  동작 블록 A  언제: 휠(아래, 제스처로 묶기)   실행 중 다시 발동: 무시
    1. step < 4 일 때만 계속
    2. step 에 +1
    3. p 를 {step} 까지 1초 동안 (가감속)
    4. 1초 기다리기
  동작 블록 B  언제: 휠(위, 제스처로 묶기)     (A와 대칭: step > 0, −1)

각 장면 요소
  값 연결  변수 p → 범위 1~2 를 750~−40 으로 → y        (물)
  값 연결  변수 p → 범위 0~0.6 을 1~0 으로 → 투명도      (첫 화면 UI) ...

단계 점 i
  값 연결  변수 step → 같을 때만(i: 1, 아니면 0.3) → 투명도
```

새로 필요한 것은 G1, G3, G5 세 개이고 G2, G4는 편의 기능이다. 이 셋만 있으면 시제품의 스크립트를 없앨 수 있다.

## 7. 호환성

- **파일 형식은 그대로 둔다.** 프리셋 모듈은 `type`과 `params`를 유지하고, 런타임에서만 기본 블록 조합으로 실행한다. 저장할 때 펼치지 않는다. 사용자가 "블록으로 펼치기"를 누를 때만 바뀐다.
- **동작 동일성은 테스트로 지킨다.**
  - 프리셋으로 옮기는 모듈마다 옛 구현과 새 구현을 같은 시각들에서 실행해 런타임 값(x, y, 회전, 크기, 투명도, 필터)을 비교하는 테스트를 먼저 만든다.
  - 기존 템플릿 픽셀 비교 테스트(`exported JS draws every template exactly like the studio`)가 그대로 통과해야 한다.
- **내보내기 크기:** JS 내보내기는 이미 129KB로 120KB 테스트 한도를 넘는다(원본 작업 사본 기준). 프리셋을 공통 블록으로 실행하면 모듈별 코드가 줄어 크기가 줄어야 한다. 크기를 단계마다 기록한다.
- **웹사이트 내보내기:** 같은 모듈 엔진을 쓰므로 함께 바뀐다. 색과 글자 출력은 HTML 요소에도 반영해야 한다.

## 8. 단계별 계획

### 1단계: 스크립트 없이 되게 (작음)

- 이벤트 `wheel`의 제스처 묶기 (G1), `swipe`
- 동작 블록 단계 `animate_var` (G3), 범위 제한·돌기 (G2), `emit` 변수 치환 (G4), `if_var` else
- 값 연결에 가공 "같을 때만" (G5), 출력 속성에 채우기 색과 글자
- **완료 기준:** 휠 단계 전환 시제품을 스크립트 없이 다시 만들어, 스튜디오 미리보기와 두 내보내기에서 실제 휠로 같은 결과가 나온다.

### 2단계: 이벤트와 값 소스 통일 (중간)

- 3.1의 이벤트 형식을 모든 모듈의 `condition`, `fireOn`, `trigger`, `triggerEvent`, `startOn`에 적용한다. 옛 파라미터는 읽을 때 변환한다.
- 3.2의 값 소스를 `readInput` 하나로 모으고, 값을 읽는 모듈이 모두 이것을 쓰게 한다.
- 값 연결의 가공 단계 목록 UI와 노드 펼침, 스프라이트 범위 변수
- **완료 기준:** 기존 테스트가 모두 통과하고, 옛 파라미터 파일과 새 형식 파일이 같은 결과를 낸다.

### 3단계: 좁은 모듈을 프리셋으로 (큼)

- 5절의 "프리셋"과 "흡수" 43개를 기본 블록 실행으로 옮긴다. 반복 모션 묶음(파형 7개)부터 시작한다.
- 모듈 추가 창을 기본 블록과 프리셋 탭으로 나누고 "블록으로 펼치기"를 넣는다.
- **완료 기준:** 모듈별 동일성 테스트 통과, 템플릿 픽셀 테스트 통과, JS 내보내기 크기 감소

## 9. 열린 질문

1. 값 연결의 가공 단계를 **한 모듈 안의 목록**으로 둘지, **모듈 스택의 별도 모듈**로 둘지. 이 문서는 목록을 권한다(동작 블록과 같은 UI, 스택 순서 실수가 줄어듦). 다만 노드 그래프와의 대응은 별도 모듈 쪽이 단순하다.
2. `carousel`과 `tabs_switch`를 프리셋으로 바꿀지. 위젯 상태(현재 번호, 자동 넘김, 클릭)가 많아 조합으로 표현하면 오히려 복잡할 수 있다.
3. 스프라이트 범위 변수의 이름 규칙(`self.x` 등)과 노드 그래프 표시
4. 프리셋 실행이 옛 구현과 소수점까지 같아야 하는지, 화면상 같으면 되는지. 템플릿 픽셀 테스트의 허용 오차가 기준 후보다.

## 10. 구현 결과 (2026-11-29)

### 10.1 정해진 열린 질문

| 질문 | 결정 |
|---|---|
| 1. 가공 단계: 한 모듈 안의 목록 / 스택의 별도 모듈 | 둘 다. `값 연결 (value_link)`은 가공 목록을 갖고, `값 가공 (value_transform)`은 같은 목록을 이전 모듈 값에 적용해 아래로 넘긴다. |
| 2. 캐러셀·탭 | 프리셋으로 옮김 |
| 3. 스프라이트 변수 표시 | 둘 다. 이름이 `self.`로 시작하면 스프라이트마다 따로 갖고, 변수 만들기에서 "이 스프라이트만"을 고를 수도 있다. 목록에는 `[내] 이름`. |
| 4. 프리셋이 옛 구현과 얼마나 같아야 하나 | 화면상 같으면 됨 (위치 1px, 회전 1°, 크기 0.01, 투명도 0.02, 색조 2°, 색 채널 6) |

### 10.2 단계별로 만든 것

- **1단계:** 발동 조건 휠(제스처로 묶기)·스와이프, 동작 블록 `변수를 천천히 바꾸기`·범위 제한과 돌기·다른 변수와 비교·건너뛰기·`{변수}` 신호 이름, 값 매핑기 "같을 때만 / 가까울수록"·채우기 색·글자 출력. 휠 단계 전환 시제품이 스크립트 없이 동작한다 (`tests/primitives.test.js`).
- **2단계:** 발동 조건 화면 진입·이탈, 마우스 나감, 누름·뗌, 변수 조건과 "위의 발동 조건이 될 때"(효과음·오디오·변수·씬 전환·등장·카운트업·타자기). 값 연결·값 가공, 공통 값 소스, 스프라이트 변수.
- **3단계:** 프리셋 35개, 모듈 추가 창의 "기본 블록" 탭과 "프리셋" 표시, 인스펙터 "블록으로 펼치기". 프리셋을 위해 값 연결에 더한 범용 기능이 많다 (문서 시간·켜져 있던 시간, 근처·눌림·클릭·키·휠 입력, 누적·프레임마다 더하기·한 번 켜지면 계속·바뀐 순간만 1 가공, 신호·보이기·테두리·글자 색 출력 등).

### 10.3 최종 분류 (등록 모듈 69개 = 67 + 값 연결 + 값 가공)

| 처리 | 개수 | 모듈 |
|---|---:|---|
| 기본 블록 | 6 | action_rules, value_link, value_transform, value_remapper, global_variable, photoshop_filter |
| 프리셋 | 35 | 5절의 "프리셋" 28개 중 26개 (`follow_target`, `screen_trigger` 제외) + "흡수" 15개 중 7개 (node_math, math_calculate, mouse_position, viewport_visibility, timer_interval, scroll_wheel, property_binding) + "엔진 (2단계 검토)"였던 carousel, tabs_switch |
| 엔진 | 27 | 5절의 엔진 17개 + follow_target, screen_trigger + "흡수" 중 click_gesture, duration_delay, stagger_domino, easing_presets, loop_mode, node_merge, tween_interpolator, condition_branch |
| 비상구 | 1 | custom_script |

계획과 달리 엔진에 남긴 것과 이유:

- `follow_target`: 등속 추적은 2D로 곧게 다가간다. 값 연결은 가로·세로를 따로 계산하므로 같은 설정이 꺾인 경로가 된다.
- `screen_trigger`: 화면 트리거 스프라이트와 같은 코드로, 모든 모듈보다 먼저 도는 1단계(트리거 대상 정하기)에서 처리된다. 모듈 순서 안에서 도는 블록으로 옮기면 같은 프레임의 "화면 트리거가 가리킬 때" 판정이 한 프레임 늦어진다.
- `click_gesture`: 더블 클릭·길게 누르기를 알아보는 인식기다 (`draggable`과 같은 부류).
- `duration_delay`, `stagger_domino`, `easing_presets`, `loop_mode`, `node_merge`, `tween_interpolator`, `condition_branch`: 아래쪽 모듈의 시계·게이트·이징·효과를 바꾸는 스택 장치라서, 자기 출력만 쓰는 블록으로는 표현되지 않는다. 대신 `sequence` 가공은 `loop_mode`를 따른다.

### 10.4 의도한 동작 차이

- 신호로 토글·카운터를 바꾸면 신호 한 번에 한 번만 바뀐다. 옛 모듈은 신호가 0.35초 남아 있는 동안 0.2초 / 0.15초 뒤 다시 바꿨다.
- 표준 "클릭했을 때" 조건을 쓰므로, 바로 이어진 두 프레임(33ms 안)의 클릭은 한 번으로 센다.
- 프레임마다 정해진 비율로 따라가던 옛 모듈(마그네틱, 상태 전환 스타일, 호버 확대, 마우스 위치, 소리 반응)은 60fps에서 같게 맞췄다. 옛 모듈은 프레임 속도에 따라 빠르기가 달랐고, 프리셋은 프레임 속도와 무관하다.
- 흔들림·무작위 떠돌기는 같은 크기로 움직이지만 모양은 부드러운 무작위(노이즈)다. 옛 흔들림은 매번 `Math.random`이었다.

### 10.5 검증

- `tests/presets.test.js`: 프리셋마다 옛 구현과 같은 문서·입력(마우스 경로, 클릭, 스크롤, 키, 휠, 신호, 소리 크기)으로 돌려 프레임마다 비교한다. 옛 구현은 `tests/legacy-modules.js`로 옮겼고 이 테스트만 페이지에 넣는다. 펼친 블록이 저장·불러오기 뒤에도 프리셋과 똑같이 움직이는지도 본다.
- 템플릿 픽셀 비교와 기존 테스트는 그대로 통과한다.

### 10.6 내보내기 크기

모듈이 있는 문서를 내보낼 때 들어가는 엔진(`ModuleEngine`, 주석·들여쓰기 뺀 크기):

| 시점 | 크기 |
|---|---:|
| 시작 전 (`b00582e`) | 84.8KB |
| 1~3단계 추가 후, 옛 구현 제거 전 | 136.5KB |
| 옛 구현을 `tests/legacy-modules.js`로 옮긴 뒤 | 111.0KB |

옛 구현을 뺀 시점에는 8절의 완료 기준 "JS 내보내기 크기 감소"를 시작 전 대비로 **충족하지 못했다** (+26KB). 값 연결·가공·새 발동 조건·프리셋 표가 늘었고, 프리셋 하나는 옛 구현보다 짧지만 공통 장치가 그보다 크다.

**문서가 쓰는 모듈만 넣기 (후속 작업).** 내보내기는 이제 엔진 소스에서 문서에 없는 모듈의 코드를 뺀다 (`PhotoshopJSExporter.usedModuleTypes`, `engineSource`).

- **빼는 것:** `update`의 모듈 `case`, `presetDefs`의 프리셋 정의, 그 모듈만 부르는 메서드 묶음(스크립트, 동작 블록, 값 연결, 폼 전송).
- **쓰는 모듈의 기준:** 문서 데이터 어디에든 있는 모듈(꺼 둔 모듈과 다른 뷰의 모듈 포함). 프리셋이 하나라도 있으면 프리셋이 펼쳐지는 기본 블록도 넣는다.
- **스크립트가 있는 문서:** 스크립트가 어떤 모듈이든 건드릴 수 있으므로 엔진 전체를 넣는다.

| 문서 | 엔진 크기 |
|---|---:|
| 엔진 전체 | 111.0KB |
| 기본 템플릿 6개 (모듈 2종씩) | 40.9KB |
| 물리 모듈 하나 | 41.0KB |
| 동작 블록 하나 | 47.3KB |
| 값 연결 하나 | 50.0KB |
| 프리셋 하나 (파동 이동) | 62.4KB |
| 프리셋 하나 (캐러셀) | 66.3KB |
| 스크립트 빼고 모든 모듈 | 107.1KB |

이로써 보통 문서는 시작 전(84.8KB)보다 작아졌고, 크기 기준을 충족한다. 모든 모듈을 한 문서에 쓰는 경우만 시작 전보다 크다. `tests/export.test.js`가 모듈 하나씩만 넣은 엔진이 모두 올바른 코드인지와, 줄인 엔진으로 내보낸 프리셋·엔진 모듈이 실제로 움직이는지를 확인한다.
