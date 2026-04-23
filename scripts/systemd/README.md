# systemd 유닛 설치

```bash
sudo cp tunareader-server.service tunareader-sidecar.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tunareader-server tunareader-sidecar
```

로그 확인:

```bash
journalctl -u tunareader-server -f
journalctl -u tunareader-sidecar -f
```

서비스 재시작:

```bash
sudo systemctl restart tunareader-server tunareader-sidecar
```
