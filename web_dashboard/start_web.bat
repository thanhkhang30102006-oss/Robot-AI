@echo off
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Khong tim thay python trong PATH.
  echo Cai Python 3 roi chay lai file nay.
  pause
  exit /b 1
)
echo Chi chay website. Muon xem log Server_AI.py tren web, dung start_all.bat.
python serve.py %*
pause
