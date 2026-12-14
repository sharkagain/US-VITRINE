# HEIC regression fixture

`example.heic` — реальный HEVC/HEIF-контейнер upstream libheif:
https://github.com/strukturag/libheif/blob/master/examples/example.heic

Используется только в тестах декодирования; не является товаром магазина и не копируется в production Docker-образ. Содержит несколько изображений: сервер выбирает primary image. Ожидаемые размеры — 1280 × 854. Тест проверяет WebP, размеры, отсутствие EXIF и ненулевую детализацию изображения.

Серверный декодер: `libheif-js` 1.23.7 (LGPL-3.0), исходники и лицензия: https://github.com/catdad-experiments/libheif-js . Поставляется как отдельная зависимость в node_modules, включая upstream license; код декодера не модифицируется. Основан на libheif: https://github.com/strukturag/libheif .
