# 🏎️ BotyaraKart

Мультиплеерная аркадная гонка в духе SuperTuxKart: three.js-фронтенд + Python Flask (WebSocket) бэкенд.

## Возможности

- **Две трассы**: слот-трасса из toy-car-kit и городская трасса из road-block/city-kit
- **Лобби с кодом комнаты**, выбор трассы и карты (5 карт со статами)
- **До 8 гонщиков**: люди + боты (минимум 2 игрока для старта, боты добивают до 8)
- **3 круга**, чекпоинты, позиция, круги, время
- **Предметы**: ракета, мини-ракеты, банан, турбо, щит — с серверной валидацией пикапов/попаданий
- **Дрифт/boost**, эмоции, WebAudio-звук двигателя и клики Kenney
- **Медали и таблица результатов** по финишу
- Клиентская аркадная физика + серверная валидация (анти-телепорт, чекпоинты, лапы)

## Запуск

```bash
python3 -m venv .venv
.venv/bin/pip install flask flask-sock brotli
.venv/bin/python server/app.py     # http://localhost:5000
```

Ассеты и шрифты уже в репозитории (`racing/assets`, `web/fonts`, `web/vendor/three`).
Трассы генерируются скриптом (уже сгенерированы):

```bash
python3 tools/build_tracks.py      # -> shared/tracks/{circuit,city}.json
```

## Управление

| Клавиша | Действие |
|---|---|
| W / ↑ | Газ |
| S / ↓ | Тормоз |
| A D / ← → | Поворот |
| Shift | Дрифт (заряд → boost) |
| Пробел | Использовать предмет |
| R | Респавн |
| E, 1–5 | Эмоции |
| M | Мьют |

## Стек

- **Фронт**: three.js 0.169 (vendored), ES-модули, Canvas/WebAudio, без сборщика
- **Бэк**: Flask + flask-sock (simple_websocket), тик-потоки 30 Гц на комнату, JSON поверх WS
- **Ассеты**: Kenney (toy-car, car, road-block, city kits), шрифты Bungee/Russo One/Lilita One
