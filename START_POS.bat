@echo off
:: This script bypasses PowerShell execution policies by using cmd directly
echo Starting Lusaka POS Development Server...
cd /d "C:\Users\CHOLAR\Downloads\project-bolt-sb1-l3tuqj1y\project"

if not exist node_modules (
    echo node_modules not found. Installing dependencies...
    call npm install
)

echo Running Vite...
call npm run dev
pause
