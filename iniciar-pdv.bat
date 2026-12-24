@echo off
chcp 65001 >nul
title VeloPDV - Sistema de Ponto de Venda
echo ============================================
echo   VeloPDV - Iniciando servidor local...
echo   PC:     http://localhost:3000
echo   Celular (camera via Wi-Fi): veja o link https:// mostrado abaixo
echo   Login padrao: admin / admin123
echo ============================================
echo.
start "" "http://localhost:3000"
node server.js
pause
