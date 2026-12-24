# 커피 메뉴 주문 (PWA + 구글 시트)

카카오톡 링크로 공유해 누구나 홈 화면에 앱처럼 설치(Progressive Web App)하고, 최대 100명의 커피 주문을 한곳에서 집계하는 웹앱입니다.
주문 저장은 **구글 시트(Apps Script)** 또는 브라우저 로컬 저장 중 선택할 수 있습니다.

## 파일 구성

| 파일 | 설명 |
| --- | --- |
| `index.html` | 웹앱 화면 (주문하기 · 주문 현황 · 메뉴 관리 3개 탭). 외부 CDN 없이 단일 파일로 동작 |
| `manifest.json` | PWA 매니페스트 (앱 이름, 아이콘, `display: standalone`) |
| `sw.js` | 서비스 워커 (정적 파일 캐시, 오프라인 열기 지원) |
| `icon-192.png`, `icon-512.png` | 앱 아이콘 (512는 maskable 겸용) |
| `Code.gs` | 구글 Apps Script 백엔드 (구글 시트 자동 생성 · API) |
| `.nojekyll` | GitHub Pages에서 Jekyll 처리 생략 |

## 빠른 시작

### 1) GitHub Pages (이미 배포됨)
- 웹앱: <https://krcomin.github.io/coffee-order/>
- 카톡방에 위 링크를 올리면, 받은 사람이 크롬/삼성 인터넷에서 열어 **앱으로 설치**할 수 있습니다.
- 카카오톡 안에서 링크를 열어도 상단 경고 배너 없이 주문 화면이 그대로 보입니다. (앱 설치는 크롬·삼성 인터넷 등 브라우저에서 열었을 때 가능합니다.)

### 2) 구글 시트 연동 (여러 사람이 함께 쓸 때)
1. 구글 시트를 새로 만들고, **확장 프로그램 → Apps Script** 를 엽니다.
2. `Code.gs` 내용 전체를 붙여넣고 저장합니다.
3. **배포 → 새 배포 → 웹 앱** 으로 배포합니다.
   - 실행 계정: **나**
   - 액세스 권한: **누구나 (Anyone)**
4. 나온 **웹 앱 URL**(`https://script.google.com/macros/s/.../exec`)을 복사합니다.
5. 웹앱의 **메뉴 관리 탭 → 구글 시트 연동** 칸에 붙여넣고 **연결 저장**을 누릅니다.
   - 또는 공유 링크 뒤에 `?api=웹앱URL` 을 붙여서 쓰면, 링크를 받은 모든 사람이 같은 구글 시트에 저장합니다. 예)
     `https://krcomin.github.io/coffee-order/?api=https://script.google.com/macros/s/XXXX/exec`
6. 처음 요청이 오면 시트에 `주문내역`, `메뉴설정` 탭이 자동으로 생기고 기본 메뉴 3개(아메리카노 · 라떼 · 바닐라라떼, 모두 HOT/ICE 가능)가 들어갑니다.

### 연동 설정 우선순위
`?api=` 주소(링크에 포함) → `localStorage('coffee_api_url')`(메뉴 관리에서 저장) → `index.html`의 `DEFAULT_API_URL` 상수 순으로 적용됩니다.

- URL이 비어 있으면 이 기기의 브라우저에만 저장하는 **로컬 모드**로 동작합니다. (같은 폰·같은 브라우저에서만 주문이 보입니다.)
- URL이 있으면 앱이 `GET ?action=state` 로 메뉴·상태·주문을 불러오고, 주문 추가/삭제, 메뉴 수정, 접수 상태 변경, 초기화 때마다 `POST`(Content-Type: `text/plain;charset=utf-8`, Apps Script CORS preflight 회피용) 후 최신 상태를 다시 불러옵니다.
- 구글 시트에 연결된 동안에는 12초마다 자동으로 최신 상태를 다시 불러옵니다.

## API 요약 (Code.gs)

- `GET ?action=state` → `{ ok, menus, status, orders, count, max, menuMax }`
- `POST` (본문은 JSON 문자열)
  - `{ action: 'addOrder', order: { id, name, temp, menuId, menuName, note, createdAt } }`
  - `{ action: 'deleteOrder', id }`
  - `{ action: 'setStatus', status: 'open' | 'closed' }`
  - `{ action: 'saveMenus', menus: [{ id, name, temp, soldOut }, ...] }`
  - `{ action: 'resetOrders' }`
- 실패 시 `{ ok: false, error: '...' }`
- 동시 요청은 `LockService.getScriptLock()` 으로 직렬 처리하고, 100명 정원을 넘으면 에러 JSON을 돌려줍니다.

## 참고
- 최대 신청 100명, 최대 메뉴 20개, 기본 메뉴 3개(`아메리카노`, `라떼`, `바닐라라떼` — 모두 `both`).
- 동적 값은 전부 `textContent`/DOM API로 렌더링하며 `alert/confirm/prompt`를 쓰지 않습니다. (화면 안 2단계 확인 UI 사용)
- 웹앱 파일을 수정한 뒤 다시 배포하려면 `sw.js`의 `CACHE_NAME` 버전을 올려 주세요. (화면은 네트워크 우선이라 다음 접속 때 반영됩니다.)
