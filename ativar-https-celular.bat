@echo off
chcp 65001 >nul
title VeloPDV - Gerar Certificado HTTPS para Celular
echo ============================================
echo   VeloPDV - Ativando HTTPS Local (Wi-Fi)
echo ============================================
echo.
python "%~dp0generate-cert.py"
echo.
echo Agora reinicie o iniciar-pdv.bat e acesse pelo celular via https://SEU_IP:3443
pause
