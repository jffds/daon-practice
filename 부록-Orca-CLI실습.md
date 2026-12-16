# 선택 부록 · Orca에서 Claude Code CLI 실습 (시간 미배정 · 핵심 결과를 끝낸 사람만)

> 모두 **자기 노트북(Windows 또는 Mac) · 본인 계정**으로 해요. 강사는 시연만 하고 대신 로그인하지 않아요.
> **Orca** = 터미널·작업 폴더를 관리하는 앱이에요. **Orca 자체는 AI 모델이 아니에요.** 일하는 AI는 **Claude Code**이고 내 구독으로 써요.
> 오늘 쓴 데스크톱 앱 Code 탭과 같은 Claude Code를 **터미널(CLI)** 에서 쓰는 거예요. CLI 사용 권한(요금제)과 앱 설치는 별개예요.
> Windows·Mac 설치·인증은 **수업 전에 미리 준비**하길 권장해요. 수업 시간 안에 초기 설정이 끝난다고 보장하지 않아요. 이 부록은 시간표에 없고 합계에 넣지 않아요. 학생 개별 성공과 교재 완성은 따로 봐요.

## 세 가지를 섞지 않기
| 어디 | 무엇 |
|---|---|
| **Orca 화면** (마우스) | 오늘 앱 폴더 고르기 · 터미널/CLI 모드로 Claude Code 열기 (메뉴 이름은 버전마다 달라요 · 강사 화면 확인) |
| **셸 명령** (터미널 · 한 번에 한 줄 · Windows는 PowerShell · Mac은 터미널 앱 zsh/bash) | 설치 1줄(내 OS 한쪽만) → 경로 확인(Windows `Get-Location` · Mac `pwd`) → `claude --version` → `claude` (버전·시작은 Windows·Mac 공통 · 아래 2~5단계에서 하나씩) |
| **Claude 안 자연어** (claude 실행 뒤) | 아래 6단계의 읽기 · 승인 후 수정 문장 |

> 슬라이드 위 **「지금 이 창」** 라벨: **Orca 창** · **터미널 창**(Windows PowerShell · Mac 터미널) · **Claude 창**(claude 실행 뒤) · **브라우저**. 라벨이 가리키는 창에서만 붙여 넣어요.

## 1. Orca와 Claude Code · Desktop Code와 CLI 차이 (설명만)
- 데스크톱 앱 Code 탭: 앱 안에 Claude Code가 들어 있어 CLI 설치가 필요 없었어요(오늘 오전).
- CLI: 터미널에서 `claude`로 실행해요. Orca는 그 터미널과 작업 폴더를 정리해 주는 앱이에요.

## 2. Orca 설치 · CLI 설치 명령
1. **Orca 창**: 공식 다운로드 https://onorca.dev/download 에서 **내 OS용**(Windows 또는 macOS) 설치 파일을 **본인이** 골라 받아 실행해요. (Windows 전용 .exe 직접 받기: https://github.com/stablyai/orca/releases/latest/download/orca-windows-setup.exe · Mac은 이 주소를 쓰지 않고 공식 다운로드에서 macOS용을 골라요)
2. **터미널 창** · Claude Code CLI: 공식 설치 명령을 **내 OS 한쪽만 1줄** 붙여 넣어요. Claude 입력창이 아니에요. (공식 안내 https://code.claude.com/docs/en/setup)
   - **Windows** · **PowerShell 창**(줄 앞에 `PS`가 보이는 창)을 새로 열고:
```powershell
irm https://claude.ai/install.ps1 | iex
```
   - **Mac** · **터미널 앱**(zsh/bash)을 새로 열고:
```bash
curl -fsSL https://claude.ai/install.sh | bash
```
- 이 단계에서는 설치 명령만 복사해요. **버전 확인·실행은 다음 단계**에서 한 줄씩 해요. 설치가 끝나면 이 창은 닫아요.
- 기본 설치는 Node.js가 따로 필요 없어요. Windows는 Git for Windows 설치를 권장해요(없으면 강사 확인).
- 관리자 권한 제한 · 회사 보안 차단 · 설치 경고가 나오면 **우회 설치를 하지 않고** 멈춰요. 강사/짝 화면으로 실습을 보고 「설치·실행 미완료 · 원인」을 적어요.

## 3. practice 폴더 고르고 경로 확인 (Orca 창 → 그 폴더의 터미널 · Windows PowerShell / Mac 터미널)
1. **Orca 창**에서 오늘 만든 event-site가 있는 **practice 폴더**를 작업 폴더로 고르고 **터미널/CLI 모드**로 열어요.
2. **Windows**: 터미널이 **PowerShell**인지 **WSL**인지 먼저 봐요. WSL이면 아래 PowerShell 명령을 그대로 치지 말고 강사를 불러요(수업 중 새 WSL 설치는 하지 않아요). **설치한 환경과 CLI를 실행하는 환경이 같아야 해요.** (WSL 확인은 Windows만 해당)
3. 내 OS 셸 명령 **1줄**:
   - **Windows** (PowerShell 터미널):
```powershell
Get-Location
```
   - **Mac** (터미널 zsh/bash):
```bash
pwd
```
- `Get-Location`(Windows) · `pwd`(Mac) 경로가 practice 폴더가 아니면 **멈추고** 폴더를 다시 골라요.

## 4. 버전 확인 (새 터미널)
설치 뒤 새로 연 터미널(방금 경로를 확인한 그 창)에 **1줄** · Windows·Mac 공통:
```text
claude --version
```
- 버전 숫자가 나오면 설치 성공. 안 나오면 새 터미널 다시 열기 1회 · 그래도 안 되면 미완료로 적어요.

## 5. Claude Code 시작 · 본인 로그인 (같은 터미널)
경로가 practice인 **같은 터미널**에 **1줄** · Windows·Mac 공통:
```text
claude
```
- 처음 `claude`를 실행하면 **본인 계정**으로 로그인하고 폴더 신뢰를 직접 확인해요 (https://code.claude.com/docs/en/quickstart). **API 키를 넣으라는 화면이 나오면 멈추고 강사에게.** 토큰·인증 코드는 공유하지 않아요.

## 6. 읽기 → 승인 후 한 곳 수정 → diff (Claude 창)
읽기만 (3분):
```text
현재 작업 폴더 경로와 CLAUDE.md, 진행메모.md, 오늘 만든 event-site 폴더의 파일부터 읽고 홈페이지 역할과 바꿀 파일을 3줄로 알려 줘.
아직 수정·설치·git 작업은 하지 마.
```
승인 후 한 곳 수정 (12분 · 계획 보고 승인 8분 + diff 확인 4분):
```text
오늘 만든 event-site/public/index.html에서 버튼 글자 한 곳만 더 크게 바꿔 줘.
먼저 파일 경로와 변경 계획을 보여 주고 내 승인 뒤에 수정해. 행사 정보·신청 칸·접수 방식은 그대로 둬.
삭제·commit·push·배포는 하지 마. 경로가 다르면 멈추고 알려 줘.
수정 뒤 바뀐 줄(diff)과 화면에서 확인할 것을 알려 줘.
```
- diff·파일 확인 (4분): 바뀐 파일이 index.html 한 곳뿐인지, 행사 정보·신청 칸·접수 방식이 그대로인지 봐요.
- 홈페이지를 새로 만들거나 재배포하지 않아요. 공개 주소에 반영하려면 별도 승인 후 GitHub·배포 순서를 따라요. 기존 파일을 **한 번만** 고쳐요. 원본이 걱정되면 수정 전에 파일 복사로 백업해요(삭제 없음).
- 경로가 잘못 선택됐으면 멈춰요. Claude가 소스를 **찾기만** 했으면 실제 완료가 아니에요.

## 7. 직접 새로고침 검사 · 기록 (브라우저)
- 내가 브라우저에서 화면을 **직접 새로고침**해 바뀐 버튼 글자를 봐요(Ego로 열어도 돼요).
- Orca 내장 브라우저 자동화·Chrome 자동화는 쓰지 않아요.
- 진행메모.md에 준비 상태 · 경로 · 바꾼 파일 · 확인/미확인 · 미완료 원인을 적어요.

## 8. 막혔을 때 (멈춤 규칙)
| 상황 | 할 일 |
|---|---|
| Orca·CLI 설치가 막힘 (관리자·회사 보안·경고) | 우회 설치 X · 멈추기 · 강사/짝 화면으로 보기 · 원인 기록 |
| `claude --version`이 안 나옴 | 새 터미널 다시 열기 1회 · 그래도 안 되면 미완료 기록 |
| 로그인 화면이 API 키를 요구 | 멈추고 강사에게 · 키·토큰 입력·공유 X |
| (Windows) 터미널이 WSL · 환경 불일치 | PowerShell 명령 그대로 치지 않기 · 강사 확인 |
| 다른 OS 명령을 침 (Windows에 curl · Mac에 irm) | 멈추고 내 OS 칸 한 줄만 다시 · 강사 확인 |
| 경로가 practice 폴더가 아님 | 멈추고 폴더 다시 고르기 |
| 삭제·commit·push·배포 제안 | 거절 · 이번 실습 범위 밖 |

## 9. 완료표 (번호만 · 실명·계정·토큰 적지 않기)
| 번호 | Orca 설치 | CLI 버전 | 본인 로그인 | 폴더 경로 | 읽기 | 수정 | 직접 확인 | 미완료 원인 |
|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | |
| 2 | | | | | | | | |
| 3 | | | | | | | | |
| 4 | | | | | | | | |
| 5 | | | | | | | | |
| 6 | | | | | | | | |
| 7 | | | | | | | | |

## 공식 안내 (조회 2026-11-11)
- Orca 공식 다운로드 (Windows·macOS 중 내 OS용 설치 파일을 본인이 골라 실행): https://onorca.dev/download
- Orca Windows 전용 설치 파일(.exe) 직접 받기 (GitHub Releases latest · Mac은 공식 다운로드에서 macOS용): https://github.com/stablyai/orca/releases/latest/download/orca-windows-setup.exe
- Orca GitHub README: https://github.com/stablyai/orca
- Orca 공식 문서 · AI 모델이 아닌 터미널·작업 폴더 관리 앱 · 내 구독 사용: https://www.onorca.dev/docs
- Claude Code 공식 문서 · 설치(Windows PowerShell · Mac 터미널): https://code.claude.com/docs/en/setup
- Claude Code 공식 문서 · 빠른 시작(본인 로그인): https://code.claude.com/docs/en/quickstart
