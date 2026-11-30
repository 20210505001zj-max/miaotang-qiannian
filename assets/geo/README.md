# 地图数据说明

`mapdata.js` 由 `scripts/build-map-data.py` 生成，随页面以 `<script>` 引入，不通过 `fetch` 加载，因此用 `file://` 打开或离线使用都可以。

- 海岸线、河流、湖泊与现代一级政区边界：依据 [Natural Earth](https://www.naturalearthdata.com/) 公有领域数据简化、裁切后写入。
- 各时期疆域、政区与都城：据公开史料自行绘制的示意图，不是精确复原，也不是对谭其骧《中国历史地图集》原图的描摹或翻绘。
- `thumbs/` 中的小图是本站根据上述数据自行导出的 SVG 预览。

重建（需本机已准备 Natural Earth 的 GeoJSON，路径见脚本内的 `/tmp/ne`）：

```
/tmp/venv/bin/python scripts/build-map-data.py
```
