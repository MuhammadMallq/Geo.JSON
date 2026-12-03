#!/usr/bin/env bash
# Pengujian VMT dengan curl memakai x,y,z yang berbeda.
# Lokal : ./test_curl.sh http://localhost:8000
# Pages : ./test_curl.sh https://muhammadmallq.github.io/Geo.JSON
BASE="${1:-https://muhammadmallq.github.io/Geo.JSON}"

# z x y  (piramida: makin besar z, makin banyak tile)
TESTS=(
  "0 0 0"
  "10 0 0"
  "16 52351 34022"
  "17 104703 68044"
  "18 209406 136089"
  "19 418811 272177"
  "18 209406 136090"
  "18 1 1"
)
printf "%-4s %-8s %-8s %-6s %-8s %s\n" Z X Y HTTP BYTES URL
for t in "${TESTS[@]}"; do
  read -r z x y <<< "$t"
  url="$BASE/tiles/$z/$x/$y.pbf"
  out=$(curl -s -o /dev/null -w "%{http_code} %{size_download}" "$url")
  printf "%-4s %-8s %-8s %-6s %-8s %s\n" "$z" "$x" "$y" ${out% *} ${out#* } "$url"
done
