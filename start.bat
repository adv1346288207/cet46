@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PORT=8765
set PY=python
where python >nul 2>nul || set PY=py

start "" cmd /c "timeout /t 1 /nobreak >nul & start http://localhost:%PORT%/"
%PY% tools\serve.py %PORT%
if errorlevel 1 (
  echo.
  echo   启动失败：需要 Python 3（https://www.python.org/），或者端口 %PORT% 被占用。
  echo   也可以直接用浏览器打开 index.html，再点右上角「导入」导入 JSON 文件。
  pause
)
