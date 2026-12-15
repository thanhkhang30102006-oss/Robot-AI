@echo off
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Khong tim thay python trong PATH.
  echo Cai Python 3 roi chay lai file nay.
  pause
  exit /b 1
)
echo Dang chay website + Server_AI.py...
echo Log server se hien o tab "Log server" tren website.
echo Nho tat Server_AI.py cu neu no dang chay o cua so khac.
python serve.py --with-server
pause
