#!/usr/bin/env python3
"""Build bundled map geometry for 庙堂千年.

Reads Natural Earth GeoJSON from /tmp/ne (public domain data, not images),
authors original period polygons as unions of modern admin blocks plus
custom masks, and writes assets/geo/mapdata.js plus SVG thumbs.

Maps are schematic (示意图). Geometry is original, not digitized from
the copyrighted 谭其骧 atlas plates.
"""
from __future__ import annotations

import json
import math
import os
from pathlib import Path

from shapely.geometry import (
    GeometryCollection,
    LineString,
    MultiLineString,
    MultiPolygon,
    Polygon,
    box,
    mapping,
    shape,
)
from shapely.ops import linemerge, orient, unary_union
from shapely import simplify

ROOT = Path(__file__).resolve().parents[1]
NE = Path("/tmp/ne")
OUT = ROOT / "assets" / "geo"
THUMBS = OUT / "thumbs"
BBOX = box(68, 15, 146, 56)
SIMPL_LAND = 0.04
SIMPL_REG = 0.045
SIMPL_RIV = 0.025
ND = 3  # coordinate decimals

PROV_ZH = {
    "Gansu": "甘肃", "Qinghai": "青海", "Guangxi": "广西", "Guizhou": "贵州",
    "Chongqing": "重庆", "Beijing": "北京", "Fujian": "福建", "Anhui": "安徽",
    "Guangdong": "广东", "Xizang": "西藏", "Xinjiang": "新疆", "Hainan": "海南",
    "Ningxia": "宁夏", "Shaanxi": "陕西", "Shanxi": "山西", "Hubei": "湖北",
    "Hunan": "湖南", "Sichuan": "四川", "Yunnan": "云南", "Hebei": "河北",
    "Henan": "河南", "Liaoning": "辽宁", "Shandong": "山东", "Tianjin": "天津",
    "Jiangxi": "江西", "Jiangsu": "江苏", "Shanghai": "上海", "Zhejiang": "浙江",
    "Jilin": "吉林", "Inner Mongol": "内蒙古", "Heilongjiang": "黑龙江",
}
PROV_ID = {
    "Gansu": "gs", "Qinghai": "qh", "Guangxi": "gx", "Guizhou": "gz",
    "Chongqing": "cq", "Beijing": "bj", "Fujian": "fj", "Anhui": "ah",
    "Guangdong": "gd", "Xizang": "xz", "Xinjiang": "xj", "Hainan": "hi",
    "Ningxia": "nx", "Shaanxi": "sn", "Shanxi": "sx", "Hubei": "hb",
    "Hunan": "hn", "Sichuan": "sc", "Yunnan": "yn", "Hebei": "he",
    "Henan": "ha", "Liaoning": "ln", "Shandong": "sd", "Tianjin": "tj",
    "Jiangxi": "jx", "Jiangsu": "js", "Shanghai": "sh", "Zhejiang": "zj",
    "Jilin": "jl", "Inner Mongol": "nm", "Heilongjiang": "hl",
}

RIVER_KEYS = [
    ("chang jiang", "长江"), ("yangtze", "长江"), ("jinsha", "金沙江"),
    ("huai", "淮河"),
    ("heilong", "黑龙江"), ("amur", "黑龙江"),
    ("liao", "辽河"),
    ("songhua", "松花江"),
    ("tarim", "塔里木河"),
    ("yalu", "鸭绿江"),
    ("tumen", "图们江"),
    ("lancang", "澜沧江"), ("mekong", "澜沧江"),
    ("salween", "怒江"), ("nu jiang", "怒江"),
    ("han shui", "汉水"), ("han river", "汉水"), ("han jiang", "汉江"),
    ("fen he", "汾河"), ("fen river", "汾河"),
    ("yarlung", "雅鲁藏布江"), ("brahmaputra", "雅鲁藏布江"),
    ("luan", "滦河"),
    ("qiantang", "钱塘江"),
]

def river_label(p):
    name = (p.get("name") or "")
    en = (p.get("name_en") or "")
    alt = (p.get("name_alt") or "")
    blob = " ".join([name, en, alt]).lower()
    if any(x in blob for x in ("yellowstone", "weir")):
        return None
    # Huang / Yellow River (name is often just "Huang")
    if "huang" in blob or ( "yellow" in blob and "yellowstone" not in blob):
        return "黄河"
    if name.strip() == "Wei" or en.strip() == "Wei" or "wei he" in blob or "wei river" in blob:
        return "渭河"
    if "jinsha" in blob and "chang jiang" not in name.lower():
        return "金沙江"
    return match_key(blob, RIVER_KEYS)

LAKE_KEYS = [
    ("qinghai", "青海湖"), ("tongting", "洞庭湖"), ("dongting", "洞庭湖"),
    ("poyang", "鄱阳湖"), ("tai hu", "太湖"), ("taihu", "太湖"), ("tai lake", "太湖"),
    ("hongze", "洪泽湖"),
    ("chao hu", "巢湖"), ("chaohu", "巢湖"), ("chao lake", "巢湖"),
    ("hulun", "呼伦湖"), ("khanka", "兴凯湖"),
    ("xingkai", "兴凯湖"), ("dian chi", "滇池"), ("dianchi", "滇池"),
    ("namtso", "纳木错"), ("nam co", "纳木错"), ("namucuo", "纳木错"),
    ("nam-tso", "纳木错"), ("tengri nor", "纳木错"),
    ("bosten", "博斯腾湖"), ("lop", "罗布泊"), ("tianchi", "天池"),
    ("sayram", "赛里木湖"),
]


def clean(g, tol):
    if g is None or g.is_empty:
        return None
    if not g.is_valid:
        g = g.buffer(0)
    if g.is_empty:
        return None
    try:
        g = simplify(g, tol, preserve_topology=True)
    except Exception:
        pass
    if not g.is_valid:
        g = g.buffer(0)
    return None if g.is_empty else g


def as_polys(g):
    if g is None or g.is_empty:
        return []
    t = g.geom_type
    if t == "Polygon":
        return [g]
    if t == "MultiPolygon":
        return list(g.geoms)
    if t == "GeometryCollection":
        out = []
        for x in g.geoms:
            out.extend(as_polys(x))
        return out
    return []


def drop_tiny(g, min_area=0.012):
    polys = [p for p in as_polys(g) if p.area >= min_area]
    if not polys:
        # keep the largest if everything is tiny but total is meaningful
        allp = as_polys(g)
        if not allp:
            return None
        allp.sort(key=lambda p: p.area, reverse=True)
        if allp[0].area < 0.001:
            return None
        polys = [allp[0]] if allp[0].area >= 0.001 else []
        if not polys:
            return None
    return unary_union(polys)


def rnd_ring(ring):
    out = []
    for x, y in ring:
        pt = [round(float(x), ND), round(float(y), ND)]
        if not out or pt != out[-1]:
            out.append(pt)
    if len(out) >= 3 and out[0] != out[-1]:
        out.append(out[0][:])
    return out if len(out) >= 4 else None


def geom_to_json(g, min_area=0.008):
    g = drop_tiny(g, min_area) if g is not None else None
    if g is None:
        return None
    # d3-geo uses spherical winding: clockwise exteriors, counterclockwise
    # holes. Shapely / GeoJSON default is the opposite. A counterclockwise
    # exterior (e.g. the hand-drawn 洞庭湖 ring) inverts and fills the globe
    # or the projection clip extent, covering the whole map with lake color.
    try:
        g = orient(g, sign=-1.0)
    except Exception:
        pass
    polys = as_polys(g)
    coords = []
    for p in polys:
        ext = rnd_ring(list(p.exterior.coords))
        if not ext:
            continue
        rings = [ext]
        for i in p.interiors:
            ir = rnd_ring(list(i.coords))
            if ir:
                rings.append(ir)
        coords.append(rings)
    if not coords:
        return None
    if len(coords) == 1:
        return {"type": "Polygon", "coordinates": coords[0]}
    return {"type": "MultiPolygon", "coordinates": coords}


def line_to_json(g):
    if g is None or g.is_empty:
        return None
    t = g.geom_type
    lines = []
    if t == "LineString":
        lines = [g]
    elif t == "MultiLineString":
        lines = list(g.geoms)
    elif t == "GeometryCollection":
        for x in g.geoms:
            if x.geom_type == "LineString":
                lines.append(x)
            elif x.geom_type == "MultiLineString":
                lines.extend(list(x.geoms))
    coords = []
    for ln in lines:
        ring = []
        for x, y in ln.coords:
            pt = [round(float(x), ND), round(float(y), ND)]
            if not ring or pt != ring[-1]:
                ring.append(pt)
        if len(ring) >= 2:
            coords.append(ring)
    if not coords:
        return None
    if len(coords) == 1:
        return {"type": "LineString", "coordinates": coords[0]}
    return {"type": "MultiLineString", "coordinates": coords}


def load_fc(path):
    with open(path) as f:
        return json.load(f)


def load_land():
    print("land…")
    fc = load_fc(NE / "land.geojson")
    geoms = []
    for ft in fc["features"]:
        try:
            g = shape(ft["geometry"])
        except Exception:
            continue
        if g.intersects(BBOX):
            geoms.append(g.intersection(BBOX))
    g = clean(drop_tiny(unary_union(geoms), 0.02), SIMPL_LAND)
    return g


def name_of(p):
    return (p.get("name") or p.get("name_en") or p.get("NAME") or "").strip()


def match_key(name, keys):
    n = name.lower()
    if not n:
        return None
    for k, zh in keys:
        if k in n:
            return zh
    return None


def load_lakes():
    print("lakes…")
    fc = load_fc(NE / "lakes.geojson")
    by = {}
    unlabeled = []
    for ft in fc["features"]:
        p = ft.get("properties") or {}
        try:
            g = shape(ft["geometry"])
        except Exception:
            continue
        if not g.intersects(BBOX):
            continue
        g = g.intersection(BBOX)
        if g.is_empty or g.area < 0.04:
            continue
        zh = match_key(name_of(p), LAKE_KEYS)
        if zh:
            by.setdefault(zh, []).append(g)
        elif g.area >= 0.15:
            unlabeled.append(g)
    out = []
    for zh, gs in by.items():
        g = clean(unary_union(gs), SIMPL_LAND)
        js = geom_to_json(g, 0.02)
        if js:
            out.append({"name": zh, "geometry": js})
    # 洞庭湖在 Natural Earth 50m 中缺失，补一个示意轮廓
    dongting = Polygon([
        (112.35, 28.85), (112.95, 28.75), (113.25, 29.05),
        (113.15, 29.55), (112.75, 29.55), (112.25, 29.35), (112.35, 28.85)
    ])
    if not any(x["name"] == "洞庭湖" for x in out):
        js = geom_to_json(dongting, 0.001)
        if js:
            out.append({"name": "洞庭湖", "geometry": js})
    ug = clean(unary_union(unlabeled), SIMPL_LAND) if unlabeled else None
    ujs = geom_to_json(ug, 0.15) if ug is not None else None
    return out, ujs


def load_rivers():
    print("rivers…")
    # prefer 10m, fall back 50m
    path = NE / "rivers10.geojson"
    if not path.exists():
        path = NE / "rivers50.geojson"
    fc = load_fc(path)
    by = {}
    for ft in fc["features"]:
        p = ft.get("properties") or {}
        zh = river_label(p)
        if not zh:
            continue
        try:
            g = shape(ft["geometry"])
        except Exception:
            continue
        if not g.intersects(BBOX):
            continue
        g = g.intersection(BBOX)
        if g.is_empty:
            continue
        by.setdefault(zh, []).append(g)
    # extra schematic tributaries if missing
    extras = {
        "渭河": LineString([(104.4, 34.55), (106.9, 34.35), (108.9, 34.38), (110.25, 34.61)]),
        "汉水": LineString([(106.95, 33.07), (109.5, 32.8), (111.2, 32.55), (112.2, 32.05), (114.25, 30.68)]),
        "汾河": LineString([(112.4, 38.8), (111.85, 37.7), (111.5, 36.5), (110.5, 35.0)]),
        "珠江": LineString([(105.55, 24.35), (108.4, 23.48), (110.5, 23.42), (111.5, 23.35), (112.6, 23.12), (113.35, 23.08)]),
    }
    out = []
    found = set()
    for zh, gs in by.items():
        g = clean(unary_union(gs), SIMPL_RIV)
        js = line_to_json(g)
        if js:
            out.append({"name": zh, "geometry": js})
            found.add(zh)
    for zh, g in extras.items():
        if zh not in found:
            js = line_to_json(g)
            if js:
                out.append({"name": zh, "geometry": js})
    print("  rivers:", [r["name"] for r in out])
    return out


def load_admin():
    print("admin…")
    fc = load_fc(NE / "ea_admin1.geojson")
    by_cn = {}
    by_a3 = {"MNG": [], "PRK": [], "KOR": [], "VNM": [], "LAO": [], "MMR": [], "TWN": [], "HKG": [], "MAC": []}
    for ft in fc["features"]:
        p = ft["properties"]
        try:
            g = shape(ft["geometry"])
        except Exception:
            continue
        a3 = p.get("a3")
        if a3 == "CHN":
            nid = PROV_ID.get(p["name"])
            if nid:
                by_cn.setdefault(nid, []).append(g)
        elif a3 in by_a3:
            by_a3[a3].append(g)
    REG = {}
    for nid, gs in by_cn.items():
        g = drop_tiny(unary_union(gs), 0.008)
        if g is not None:
            REG[nid] = g
    for a3, nid in (("MNG", "mn"), ("PRK", "kp"), ("KOR", "kr"), ("LAO", "la"),
                    ("MMR", "mm"), ("TWN", "tw"), ("HKG", "hk"), ("MAC", "mo")):
        if by_a3[a3]:
            g = drop_tiny(unary_union(by_a3[a3]), 0.002)
            if g is not None:
                REG[nid] = g
    if by_a3["VNM"]:
        vn = unary_union(by_a3["VNM"])
        REG["vn"] = vn
        REG["vn_n"] = vn.intersection(box(102, 16.8, 110.5, 23.5))
    print("  cn blocks", [k for k in PROV_ID.values() if k in REG], "others", [k for k in REG if k not in PROV_ID.values()])
    return REG


def split_lat(g, lat):
    south = g.intersection(box(-180, -90, 180, lat))
    north = g.intersection(box(-180, lat, 180, 90))
    return south, north


def split_lon(g, lon):
    west = g.intersection(box(-180, -90, lon, 90))
    east = g.intersection(box(lon, -90, 180, 90))
    return west, east


def add_splits(REG):
    def put(i, g):
        if g is None or g.is_empty:
            return
        if not g.is_valid:
            g = g.buffer(0)
        if not g.is_empty:
            REG[i] = g

    # Shaanxi: 汉中 / 关中 / 陕北
    sn = REG["sn"]
    han, rest = split_lat(sn, 33.75)
    guan, bei = split_lat(rest, 36.35)
    put("sn_han", han)
    put("sn_guan", guan)
    put("sn_bei", bei)

    sx = REG["sx"]
    sx_s, sx_n = split_lat(sx, 37.15)
    put("sx_s", sx_s)
    put("sx_n", sx_n)

    he = REG["he"]
    he_s, he_n = split_lat(he, 39.05)
    put("he_s", he_s)
    put("he_n", he_n)

    ha = REG["ha"]
    ha_w, ha_e = split_lon(ha, 113.45)
    # Nanyang basin ~ southwest Henan
    nanyang = ha.intersection(box(110.5, 32.2, 113.6, 33.7))
    put("ha_ny", nanyang)
    put("ha_w", ha_w.difference(nanyang) if nanyang and not nanyang.is_empty else ha_w)
    put("ha_e", ha_e)

    js, ah, hb = REG["js"], REG["ah"], REG["hb"]
    js_s, js_mid = split_lat(js, 32.25)  # south of Yangtze, then mid
    js_m, js_n = split_lat(js_mid, 33.55)
    put("js_s", js_s)   # 江南
    put("js_m", js_m)   # 江淮
    put("js_n", js_n)   # 淮北

    ah_s, ah_mid = split_lat(ah, 31.6)
    ah_m, ah_n = split_lat(ah_mid, 33.3)
    put("ah_s", ah_s)
    put("ah_m", ah_m)
    put("ah_n", ah_n)

    hb_s, hb_n = split_lat(hb, 31.05)
    put("hb_s", hb_s)
    put("hb_n", hb_n)

    sd = REG["sd"]
    sd_w, sd_e = split_lon(sd, 119.0)
    put("sd_w", sd_w)
    put("sd_e", sd_e)

    gs = REG["gs"]
    gs_hex, gs_e = split_lon(gs, 103.05)
    put("gs_hexi", gs_hex)
    put("gs_e", gs_e)

    sc = REG["sc"]
    sc_w, sc_e = split_lon(sc, 103.15)
    put("sc_w", sc_w)
    put("sc_e", sc_e)

    yn = REG["yn"]
    yn_w, yn_e = split_lon(yn, 100.95)
    put("yn_w", yn_w)
    put("yn_e", yn_e)

    ln = REG["ln"]
    ln_w, ln_e = split_lon(ln, 122.0)
    put("ln_w", ln_w)
    put("ln_e", ln_e)

    nm = REG["nm"]
    put("nm_hetao", nm.intersection(box(105.0, 39.15, 112.6, 42.0)))
    put("nm_south", nm.intersection(box(105.0, 37.4, 121.5, 43.3)))
    put("nm_east", nm.intersection(box(116.5, 41.5, 126.5, 50.5)))
    put("nm_west", nm.intersection(box(97.0, 37.5, 106.5, 45.5)))

    xj = REG["xj"]
    put("xj_tarim", xj.intersection(box(73.0, 35.4, 94.0, 42.6)))
    put("xj_north", xj.intersection(box(79.0, 42.6, 96.0, 49.5)))
    put("xj_hami", xj.intersection(box(87.5, 41.2, 96.5, 45.2)))

    # early cores (masks ∩ land-ish provinces)
    put("xia_core", box(111.0, 33.85, 114.55, 35.65).intersection(
        unary_union([REG["ha"], REG.get("sx_s", REG["sx"])])))
    put("shang_core", unary_union([
        REG["ha"],
        REG.get("sd_w", REG["sd"]).intersection(box(114.2, 34.2, 118.2, 37.6)),
        REG.get("he_s", REG["he"]).intersection(box(113.0, 35.0, 116.8, 38.0)),
        REG.get("sx_s", REG["sx"]).intersection(box(110.3, 34.6, 114.0, 36.8)),
        REG.get("sn_guan", REG["sn"]).intersection(box(109.3, 34.0, 111.0, 35.6)),
    ]))
    put("zhou_wangji", unary_union([
        REG.get("sn_guan", REG["sn"]),
        box(111.8, 34.3, 113.2, 35.1).intersection(REG["ha"]),
    ]))
    # 先秦诸侯的较小核心，避免大国多边形完全盖住小国
    put("lu_core", REG["sd"].intersection(box(116.45, 34.75, 117.95, 36.1)))
    if "lu_core" in REG:
        put("qi_core", REG["sd"].difference(REG["lu_core"]))
    else:
        put("qi_core", REG["sd"])
    put("yue_core", REG["zj"].intersection(box(119.5, 27.4, 122.5, 29.95)))
    put("wu_core", unary_union([
        REG["js_s"], REG["sh"],
        REG["zj"].intersection(box(119.5, 29.9, 122.5, 31.7)),
    ]))
    put("zheng_core", REG["ha"].intersection(box(113.05, 34.2, 114.05, 34.85)))
    put("zhou_luo", REG["ha"].intersection(box(112.15, 34.4, 112.85, 34.9)))
    put("wei_wei", unary_union([
        REG["ha"].intersection(box(114.0, 35.15, 115.7, 36.15)),
        REG["he"].intersection(box(114.0, 35.7, 115.5, 36.4)),
    ]))
    put("song_core", unary_union([
        REG["ha"].intersection(box(114.7, 33.9, 116.3, 34.95)),
        REG["ah"].intersection(box(115.5, 33.5, 117.0, 34.5)),
    ]))
    put("zhongshan", REG["he"].intersection(box(113.85, 37.85, 115.4, 38.95)))
    put("han_zg", unary_union([
        REG["ha"].intersection(box(111.6, 33.7, 113.9, 35.1)),
        REG["sx"].intersection(box(111.6, 35.2, 113.4, 37.0)),
    ]))
    put("wei_zg", unary_union([
        REG["sx"].intersection(box(110.2, 34.7, 113.0, 36.4)),
        REG["ha"].intersection(box(113.5, 34.5, 116.0, 36.2)),
        REG["he"].intersection(box(114.0, 36.0, 116.0, 37.2)),
    ]))
    zs = REG.get("zhongshan")
    he_s = REG.get("he_s", REG["he"])
    put("zhao_zg", unary_union([
        REG["sx_n"],
        (he_s.difference(zs) if zs is not None and not zs.is_empty else he_s),
        REG["he"].intersection(box(113.0, 36.3, 116.5, 38.3)),
    ]))

    # 交趾北（红河三角洲至清化一带）
    if "vn_n" in REG:
        put("jiaozhi", unary_union([
            REG["vn_n"].intersection(box(102.0, 17.5, 110.0, 23.5)),
        ]))
    # 朝鲜北部（汉四郡示意）
    if "kp" in REG:
        put("lelang", REG["kp"].intersection(box(124.0, 37.4, 131.0, 42.2)))
    # 吐谷浑 / 青海湖一带
    put("tuyuhun", unary_union([
        REG["qh"].intersection(box(94.0, 33.0, 103.0, 38.8)),
        REG["gs"].intersection(box(98.0, 34.5, 103.0, 38.2)),
    ]))
    # 南诏 / 大理
    put("nanzhao", unary_union([
        REG.get("yn_w", REG["yn"]),
        REG["yn"].intersection(box(99.5, 23.0, 103.2, 27.8)),
    ]))
    # 西夏示意
    put("xixia", unary_union([
        REG["nx"],
        REG.get("gs_hexi", REG["gs"]),
        REG.get("nm_hetao", REG["nm"]),
        REG.get("nm_west", REG["nm"]).intersection(box(99, 37.5, 107, 42.5)),
        REG.get("sn_bei", REG["sn"]).intersection(box(106.5, 36.5, 110.2, 39.6)),
        REG.get("gs_e", REG["gs"]).intersection(box(102.5, 36.2, 107.5, 40.0)),
    ]))
    # 燕云十六州示意
    put("yanyun", unary_union([
        REG["bj"], REG["tj"], REG.get("he_n", REG["he"]),
        REG["he"].intersection(box(112.5, 39.0, 119.8, 42.2)),
    ]))


# ---------- period recipes ----------
# Each unit: id, name, kind (core|neighbor|protectorate|activity), regions[], info?, color?

def units(*rows):
    out = []
    for row in rows:
        u = {"id": row[0], "name": row[1], "kind": row[2], "regions": row[3]}
        if len(row) > 4 and row[4]:
            u["info"] = row[4]
        if len(row) > 5 and row[5]:
            u["color"] = row[5]
        out.append(u)
    return out


def divs(*rows):
    out = []
    for row in rows:
        d = {"id": row[0], "name": row[1], "regions": row[2]}
        if len(row) > 3 and row[3]:
            d["seat"] = row[3]
        if len(row) > 4 and row[4]:
            d["info"] = row[4]
        out.append(d)
    return out


# Shared region groups
PROPER = [
    "ha", "sd", "he", "sx", "sn", "gs_e", "nx", "sc", "cq", "hb", "hn", "jx",
    "ah", "js", "sh", "zj", "fj", "gd", "gx", "gz", "bj", "tj",
]
# Qin without Hexi, Yunnan, Hainan, Qinghai, NE beyond Liaoning, Xinjiang, Tibet
QIN = [
    "ha", "sd", "he", "sx", "sn", "gs_e", "nx", "sc", "cq", "hb", "hn", "jx",
    "ah", "js", "sh", "zj", "fj", "gd", "gx", "gz", "bj", "tj", "ln", "nm_hetao",
]
HAN_CORE = QIN + ["gs_hexi", "hi", "yn_e", "nm_south"]

# 汉十三州 + 司隶（示意）
HAN_ZHOU = divs(
    ("sili", "司隶校尉部", ["sn_guan", "sx_s", "ha_w"], "洛阳", "治京师附近，监察中央与三辅、三河、弘农。"),
    ("yu", "豫州", ["ha_e"], "谯", "今河南东部一带。"),
    ("yan", "兖州", ["sd_w", "ha_e"], "昌邑", "今山东西南部、河南东部。与豫州交界为示意。"),
    ("qing", "青州", ["sd_e"], "临淄", "今山东东部。"),
    ("xu", "徐州", ["js_n", "js_m", "sd_w"], "郯", "今江苏北部、山东南部。"),
    ("ji", "冀州", ["he_s"], "鄗", "今河北中南部。"),
    ("you", "幽州", ["he_n", "bj", "tj", "ln"], "蓟", "今河北北部、京津与辽东；武帝时还监朝鲜诸郡。"),
    ("bing", "并州", ["sx_n", "sn_bei"], "晋阳", "今山西大部、陕北一带。"),
    ("shuofang", "朔方", ["nm_hetao", "nx"], "朔方", "河套、北地一带，后并入他州。"),
    ("liang", "凉州", ["gs_e", "gs_hexi"], "陇县", "今甘肃、河西走廊；西域都护府别述。"),
    ("yi", "益州", ["sc", "cq", "sn_han", "gz", "yn_e"], "成都", "今四川、重庆、汉中及西南夷新郡。"),
    ("jing", "荆州", ["hb", "hn", "ha_ny"], "汉寿", "今湖北、湖南及南阳一带。"),
    ("yang", "扬州", ["js_s", "sh", "zj", "ah", "jx", "fj"], "历阳", "今淮南以南至闽中。"),
    ("jiaozhi", "交趾刺史部", ["gd", "gx", "hi", "jiaozhi"], "龙编", "今两广、海南及越南北部。"),
)

# 唐十五道（开元，示意）+ 羁縻
TANG_DAO = divs(
    ("jingji", "京畿道", ["sn_guan"], "长安", "开元析置，辖京师附近。"),
    ("guannei", "关内道", ["sn_bei", "nx", "nm_hetao"], "长安", "今陕北、宁夏、河套。"),
    ("duji", "都畿道", ["ha_w"], "洛阳", "东都附近。"),
    ("henan", "河南道", ["ha_e", "sd", "js_n"], "汴州", "今河南东部、山东、淮北。"),
    ("hedong", "河东道", ["sx"], "河中", "今山西。"),
    ("hebei", "河北道", ["he", "bj", "tj", "ln_w"], "魏州", "今河北、京津及辽西一带。"),
    ("longyou", "陇右道", ["gs_e", "gs_hexi"], "鄯州", "今甘肃、河西；西域都护别以羁縻绘出。"),
    ("shannan_e", "山南东道", ["hb_n", "ha_ny"], "襄州", "今湖北北部、南阳。"),
    ("shannan_w", "山南西道", ["sn_han", "sc_e"], "梁州", "今汉中及四川东北。"),
    ("huainan", "淮南道", ["js_m", "ah_m"], "扬州", "淮河与长江之间。"),
    ("jiangnan_e", "江南东道", ["js_s", "sh", "zj", "fj"], "苏州", "今江南东岸至福建。"),
    ("jiangnan_w", "江南西道", ["jx", "ah_s", "hn", "hb_s"], "洪州", "今江西、湖南及皖南、鄂南。"),
    ("qianzhong", "黔中道", ["gz", "cq"], "黔州", "今贵州及重庆南部一带。"),
    ("jiannan", "剑南道", ["sc_e", "sc_w", "yn_e"], "成都", "今四川及滇东北；滇西见南诏。"),
    ("lingnan", "岭南道", ["gd", "gx", "hi"], "广州", "今两广、海南；安南都护别述。"),
)

# 北宋主要路（示意，约政和）
SONG_LU = divs(
    ("jingji", "京畿路", ["ha_e"], "开封", "都城开封府附近。"),
    ("jingdong", "京东路", ["sd"], "济南", "今山东一带（东、西路合绘）。"),
    ("jingxi", "京西路", ["ha_w", "ha_ny", "hb_n"], "河南府", "今河南西部、襄邓一带。"),
    ("hebei", "河北路", ["he_s"], "真定", "今河北中南部（燕云已入辽）。"),
    ("hedong", "河东路", ["sx"], "太原", "今山西。"),
    ("yongxing", "永兴军路", ["sn_guan", "sn_bei"], "京兆", "今陕西大部。"),
    ("qinfeng", "秦凤路", ["gs_e"], "秦州", "今甘肃东部。"),
    ("huainan", "淮南路", ["js_n", "js_m", "ah_n", "ah_m"], "扬州", "淮东、淮西合绘。"),
    ("liangzhe", "两浙路", ["zj", "js_s", "sh"], "杭州", "今浙江及苏南。"),
    ("jiangnan", "江南路", ["jx", "ah_s"], "江宁", "江南东、西路合绘。"),
    ("jinghu", "荆湖路", ["hb_s", "hn"], "江陵", "荆湖北、南路合绘。"),
    ("chengdu", "川峡四路", ["sc", "cq", "sn_han"], "成都", "成都府、梓、利、夔四路合绘。"),
    ("fujian", "福建路", ["fj"], "福州", "今福建。"),
    ("guangnan_e", "广南东路", ["gd", "hi"], "广州", "今广东、海南。"),
    ("guangnan_w", "广南西路", ["gx"], "桂州", "今广西。"),
)

# 元行省（约 1294–1330，示意）
YUAN_SHENG = divs(
    ("zhongshu", "中书省（腹里）", ["he", "bj", "tj", "sd", "sx"], "大都", "由中书省直接管辖的腹里。"),
    ("lingbei", "岭北行省", ["mn", "nm"], "和林", "蒙古高原，治和林。"),
    ("liaoyang", "辽阳行省", ["ln", "jl", "hl"], "辽阳", "今东北地区。"),
    ("henan", "河南江北行省", ["ha", "js_n", "js_m", "ah_n", "ah_m", "hb_n"], "汴梁", "黄河以南至江北。"),
    ("shaanxi", "陕西行省", ["sn", "gs_e", "nx"], "奉元", "今陕西、陇东、宁夏。"),
    ("sichuan", "四川行省", ["sc", "cq"], "成都", "今四川、重庆。"),
    ("gansu", "甘肃行省", ["gs_hexi", "xj_hami"], "甘州", "河西至哈密一带。"),
    ("yunnan", "云南行省", ["yn", "nanzhao"], "中庆", "今云南及周边。"),
    ("jiangzhe", "江浙行省", ["js_s", "sh", "zj", "fj", "ah_s"], "杭州", "江南至福建。"),
    ("jiangxi", "江西行省", ["jx", "gd"], "龙兴", "今江西、广东。"),
    ("huguang", "湖广行省", ["hb_s", "hn", "gx", "gz", "hi"], "武昌", "今湖北、湖南、广西、贵州一带。"),
    ("xuanzheng", "宣政院辖地", ["xz", "qh", "sc_w"], "吐蕃", "吐蕃、朵甘思等地，由宣政院管辖。"),
)

# 明两京十三司（约 1580）
MING_SI = divs(
    ("beizhili", "京师（北直隶）", ["he", "bj", "tj"], "顺天", "京师附近，不设布政使司。"),
    ("nanzhili", "南京（南直隶）", ["js", "ah", "sh"], "应天", "南京附近。"),
    ("shandong", "山东", ["sd"], "济南", None),
    ("shanxi", "山西", ["sx"], "太原", None),
    ("henan", "河南", ["ha"], "开封", None),
    ("shaanxi", "陕西", ["sn", "gs", "nx"], "西安", "明陕西含甘肃、宁夏一带。"),
    ("sichuan", "四川", ["sc", "cq"], "成都", None),
    ("jiangxi", "江西", ["jx"], "南昌", None),
    ("huguang", "湖广", ["hb", "hn"], "武昌", "今湖北、湖南。"),
    ("zhejiang", "浙江", ["zj"], "杭州", None),
    ("fujian", "福建", ["fj"], "福州", None),
    ("guangdong", "广东", ["gd", "hi"], "广州", None),
    ("guangxi", "广西", ["gx"], "桂林", None),
    ("yunnan", "云南", ["yn"], "云南府", None),
    ("guizhou", "贵州", ["gz"], "贵阳", None),
    ("liaodong", "辽东都司", ["ln"], "辽阳", "军事都司，非布政使司。"),
)

# 清十八省+将军+藩部（约 1820）
QING_SHENG = divs(
    ("zhili", "直隶", ["he", "bj", "tj"], "保定", None),
    ("jiangsu", "江苏", ["js", "sh"], "江宁/苏州", None),
    ("anhui", "安徽", ["ah"], "安庆", None),
    ("shanxi", "山西", ["sx"], "太原", None),
    ("shandong", "山东", ["sd"], "济南", None),
    ("henan", "河南", ["ha"], "开封", None),
    ("shaanxi", "陕西", ["sn"], "西安", None),
    ("gansu", "甘肃", ["gs", "nx", "qh"], "兰州", "1820 年青海部分事务亦属陕甘。"),
    ("zhejiang", "浙江", ["zj"], "杭州", None),
    ("jiangxi", "江西", ["jx"], "南昌", None),
    ("hubei", "湖北", ["hb"], "武昌", None),
    ("hunan", "湖南", ["hn"], "长沙", None),
    ("sichuan", "四川", ["sc", "cq"], "成都", None),
    ("fujian", "福建（含台湾）", ["fj", "tw"], "福州", "台湾当时属福建。"),
    ("guangdong", "广东", ["gd", "hi"], "广州", None),
    ("guangxi", "广西", ["gx"], "桂林", None),
    ("yunnan", "云南", ["yn"], "云南府", None),
    ("guizhou", "贵州", ["gz"], "贵阳", None),
    ("shengjing", "盛京将军", ["ln"], "盛京", "东北将军辖区。"),
    ("jilin", "吉林将军", ["jl"], "吉林", None),
    ("heilongjiang", "黑龙江将军", ["hl"], "齐齐哈尔", None),
    ("neimeng", "内扎萨克蒙古", ["nm"], "——", "内蒙古各盟旗，示意范围。"),
    ("waimeng", "外藩蒙古", ["mn"], "库伦", "外蒙古各部，示意范围。"),
    ("xinjiang", "伊犁将军（新疆）", ["xj"], "伊犁", "1884 年始建行省；1820 年为将军辖区。"),
    ("xizang", "西藏", ["xz"], "拉萨", "驻藏大臣与达赖、班禅系统。"),
)


PERIODS = {
    "xia": {
        "view": [109.5, 32.8, 115.5, 36.6],
        "units": units(
            ("xia", "夏活动范围（示意）", "activity", ["xia_core"],
             "夏的精确疆域无法复原。图中仅为中原伊洛—郑州一带的活动范围示意，不是王朝边界。"),
        ),
        "divisions": [],
    },
    "shang": {
        "view": [107, 31.5, 121, 39.5],
        "units": units(
            ("shang", "商（王畿与内服，示意）", "core", ["shang_core"],
             "以殷（今安阳）为中心的商文明核心区示意，控制范围随时期进退。"),
            ("fang", "周边方国（示意）", "neighbor",
             ["sn_bei", "sx_n", "he_n", "sd_e", "ah_n", "hb_n"],
             "外服方国分布为示意，并非固定边界。", "#7a6a55"),
        ),
    },
    "xizhou": {
        "view": [104, 30.5, 123, 42.5],
        "units": units(
            ("wangji", "周王畿（宗周、成周）", "core", ["zhou_wangji"],
             "西都镐京所在的关中，与东都洛邑一带。"),
            ("qi", "齐", "core", ["qi_core"], "都营丘（临淄）。", "#c0392b"),
            ("lu", "鲁", "core", ["lu_core"], "都曲阜。", "#8b1e1e"),
            ("yan", "燕", "core", ["bj", "he_n", "tj"], "都蓟。", "#2c5d8a"),
            ("jin", "晋", "core", ["sx"], "都于翼、绛一带。", "#6b4a3e"),
            ("wei", "卫", "core", ["wei_wei"], "黄河中游一带。", "#5d4a6b"),
            ("song", "宋", "core", ["song_core"], "都商丘。", "#8b6914"),
            ("chu", "楚（早期）", "core", ["hb"], "都丹阳、稍后郢；春秋前夕楚地主要在今湖北。", "#2e6b5e"),
            ("qin", "秦（西陲）", "core", ["gs_e", "sn_guan"], "都于西犬丘、稍后雍。", "#2f2a26"),
        ),
    },
    "chunqiu": {
        "view": [103, 27.5, 123.5, 43],
        "units": units(
            ("zhou", "周王室", "core", ["zhou_luo"], "洛邑附近，天子地盘已很小。", "#7a6a55"),
            ("qi", "齐", "core", ["qi_core"], "桓公时代的东方大国。", "#c0392b"),
            ("lu", "鲁", "core", ["lu_core"], "都曲阜。", "#8b1e1e"),
            ("jin", "晋", "core", ["sx", "he_s"], "文公以后的中原霸主。", "#6b4a3e"),
            ("qin", "秦", "core", ["sn", "gs_e"], "据关中，向西、向东发展。", "#2f2a26"),
            ("chu", "楚", "core", ["hb", "hn", "ha_ny", "ah_s", "jx"], "据江汉，北向争霸。", "#2e6b5e"),
            ("song", "宋", "core", ["song_core"], "都商丘。", "#8b6914"),
            ("zheng", "郑", "core", ["zheng_core"], "新郑一带。", "#a0522d"),
            ("wei", "卫", "core", ["wei_wei"], "迁徙后据河南东北。", "#5d4a6b"),
            ("yan", "燕", "core", ["bj", "he_n", "tj"], "北方之国。", "#2c5d8a"),
            ("wu", "吴", "core", ["wu_core"], "晚期兴起于江南。", "#3a6e9e"),
            ("yue", "越", "core", ["yue_core"], "会稽一带。", "#4a5a6b"),
        ),
    },
    "zhanguo": {
        "view": [102, 21.5, 124, 43.5],
        "units": units(
            ("qin", "秦", "core", ["sn", "gs_e", "nx"], "都咸阳；此时尚未取巴蜀（前316）以外的南土，本图取前350年左右。", "#2f2a26"),
            ("qi", "齐", "core", ["sd"], "都临淄。", "#c0392b"),
            ("chu", "楚", "core", ["hb", "hn", "jx", "ah", "js_s", "sh", "zj", "ha_ny", "cq"], "都郢，疆域最广。", "#2e6b5e"),
            ("yan", "燕", "core", ["bj", "tj", "he_n", "ln_w"], "都蓟。", "#2c5d8a"),
            ("han", "韩", "core", ["han_zg"], "都新郑，据宜阳、上党一带。", "#8b6914"),
            ("zhao", "赵", "core", ["zhao_zg"], "都邯郸。", "#6b4a3e"),
            ("wei", "魏", "core", ["wei_zg"], "都大梁；与韩、赵交界为示意。", "#5d4a6b"),
            ("zhongshan", "中山", "core", ["zhongshan"], "河北中部一小国，后为赵所灭。", "#7a6a55"),
            ("shu", "蜀、巴（尚未入秦）", "neighbor", ["sc", "cq"], "前316 年前后陆续为秦所并。", "#4a5a6b"),
        ),
    },
    "qin": {
        "view": [100, 18, 132, 44.5],
        "units": units(
            ("qin", "秦", "core", QIN, "统一后的秦帝国核心，北取河南地（河套），南置南海、桂林、象郡，东北至辽东。"),
            ("xiongnu", "匈奴", "neighbor", ["mn", "nm"], "漠南漠北游牧联盟，与秦对峙于阴山一带。"),
        ),
        "divisions": divs(
            ("neishi", "内史", ["sn_guan"], "咸阳", "京师附近，相当于后来的三辅。"),
            ("shang", "上郡", ["sn_bei"], "肤施", None),
            ("longxi", "陇西、北地", ["gs_e", "nx"], "狄道", "西部边郡示意。"),
            ("henandi", "九原一带（河南地）", ["nm_hetao"], "九原", "蒙恬北逐匈奴后所置。"),
            ("hanzhong", "汉中", ["sn_han"], "南郑", None),
            ("bashu", "巴、蜀", ["sc", "cq"], "成都", None),
            ("nanyang", "南阳", ["ha_ny"], "宛", None),
            ("nanjun", "南郡", ["hb"], "江陵", None),
            ("changsha", "长沙", ["hn"], "临湘", None),
            ("jiujiang", "九江", ["jx", "ah"], "寿春", None),
            ("kuaiji", "会稽", ["js_s", "sh", "zj"], "吴", None),
            ("qijun", "齐郡、琅邪", ["sd"], "临淄", "原齐地诸郡合绘。"),
            ("taiyuan", "太原、河东", ["sx"], "晋阳", None),
            ("handan", "邯郸、巨鹿", ["he_s"], "邯郸", None),
            ("yuyang", "渔阳、上谷", ["he_n", "bj", "tj"], "渔阳", None),
            ("liaodong", "辽东、辽西", ["ln"], "襄平", None),
            ("nanhai", "南海", ["gd"], "番禺", None),
            ("guilin", "桂林", ["gx"], "桂林", None),
            ("xiang", "象郡", ["jiaozhi"], "象郡", "今越南北部至桂南一带，治所说法不一。"),
            ("qianzhong", "黔中", ["gz"], "黔中", None),
            ("minzhong", "闽中", ["fj"], "东冶", "秦末始见记载，范围为示意。"),
            ("sanchuan", "三川、颍川、砀", ["ha"], "洛阳", "中原诸郡合绘。"),
            ("donghai", "薛、东海、泗水", ["js_n", "js_m"], "彭城", None),
        ),
    },
    "xihan": {
        "view": [73, 17, 133, 45],
        "units": units(
            ("han", "西汉", "core", HAN_CORE, "武帝以后的汉帝国核心，含河西、西南夷新郡、岭南与辽东。"),
            ("xiyu", "西域都护府（示意）", "protectorate", ["xj_tarim", "xj_hami"],
             "前60 年置西域都护，统辖塔里木绿洲诸国，并非郡县化的连续疆土。"),
            ("lelang", "朝鲜四郡（示意）", "protectorate", ["lelang"],
             "前108 年灭卫氏朝鲜后所置，乐浪等郡在今朝鲜北部。"),
            ("xiongnu", "匈奴", "neighbor", ["mn", "nm"], "宣帝以后呼韩邪附汉，但仍是独立的草原政权。"),
        ),
        "divisions": HAN_ZHOU,
    },
    "xin": {
        "view": [73, 17, 133, 45],
        "units": units(
            ("xin", "新", "core", HAN_CORE, "新朝大体承西汉之疆，地名多有改易。"),
            ("xiyu", "西域（时断时续）", "protectorate", ["xj_tarim", "xj_hami"], "王莽时期与西域关系恶化，都护体系逐渐瓦解。"),
            ("xiongnu", "匈奴", "neighbor", ["mn", "nm"], None),
        ),
        "divisions": HAN_ZHOU,
    },
    "donghan": {
        "view": [85, 17, 131, 44.5],
        "units": units(
            ("han", "东汉", "core", QIN + ["gs_hexi", "hi", "yn_e"], "都洛阳。朝鲜四郡大多已退，西域时通时绝。"),
            ("xiyu", "西域（间歇）", "protectorate", ["xj_tarim", "xj_hami"], "班超等人曾再通西域，效力随时期变化，故以浅色表示。"),
            ("xianbei", "鲜卑等", "neighbor", ["mn", "nm"], "北匈奴西迁后，鲜卑据有蒙古高原。"),
        ),
        "divisions": HAN_ZHOU,
    },
    "sanguo": {
        "view": [97, 18, 131, 43.5],
        "units": units(
            ("wei", "曹魏", "core",
             ["ha", "sd", "he", "sx", "sn", "gs_e", "gs_hexi", "nx", "nm_hetao", "bj", "tj", "ln", "js_n", "ah_n", "hb_n"],
             "都洛阳，据有北方。", "#4a5a7a"),
            ("shu", "蜀汉", "core", ["sc", "cq", "sn_han", "yn_e", "gz"],
             "都成都，据巴蜀与南中。", "#2e6b5e"),
            ("wu", "孙吴", "core", ["js_s", "js_m", "sh", "zj", "fj", "ah_s", "ah_m", "jx", "hn", "hb_s", "gd", "gx", "hi", "jiaozhi"],
             "都建业，据江南与交州。", "#a8322d"),
        ),
    },
    "xijin": {
        "view": [95, 18, 132, 44],
        "units": units(
            ("jin", "西晋", "core",
             HAN_CORE + ["jiaozhi"],
             "太康元年灭吴后短暂统一。地方为十九州，本图只绘统一后的轮廓。"),
        ),
    },
    "dongjin": {
        "view": [92, 18, 132, 44],
        "units": units(
            ("qin", "前秦", "core",
             ["ha", "sd", "he", "sx", "sn", "gs_e", "gs_hexi", "nx", "nm_hetao", "bj", "tj", "ln",
              "sc", "cq", "sn_han", "hb_n", "ah_n", "js_n"],
             "苻坚在淝水之战前大致统一北方，并一度取得梁、益。", "#6b4a3e"),
            ("jin", "东晋", "core",
             ["js_s", "js_m", "sh", "zj", "fj", "ah_s", "ah_m", "jx", "hn", "hb_s", "gd", "gx", "hi"],
             "都建康，据有淮南、江南与岭南。", "#4a5a6b"),
            ("tuyuhun", "吐谷浑", "neighbor", ["tuyuhun"], "活动于今青海一带。"),
        ),
    },
    "nanbei": {
        "view": [92, 18, 132, 44],
        "units": units(
            ("wei", "北魏", "core",
             ["ha", "sd", "he", "sx", "sn", "gs_e", "gs_hexi", "nx", "nm_hetao", "bj", "tj", "ln", "ah_n", "js_n"],
             "太武帝灭北凉（439）后统一北方，都平城。", "#3e5a5a"),
            ("song", "刘宋", "core",
             ["js_s", "js_m", "sh", "zj", "fj", "ah_s", "ah_m", "jx", "hn", "hb", "gd", "gx", "hi", "sc", "cq", "sn_han"],
             "元嘉时期的南朝，都建康，仍据有巴蜀与淮水以南。", "#a8322d"),
            ("tuyuhun", "吐谷浑", "neighbor", ["tuyuhun"], None),
            ("rouran", "柔然", "neighbor", ["mn", "nm"], "蒙古高原上的柔然汗国。"),
        ),
    },
    "sui": {
        "view": [97, 18, 131, 44.5],
        "units": units(
            ("sui", "隋", "core",
             QIN + ["gs_hexi", "hi", "yn_e", "jiaozhi"],
             "统一南北。大业年间改州为郡，郡数约一百九十，图中不逐一绘出，只给出统一后的轮廓。"),
            ("tujue", "突厥", "neighbor", ["mn", "nm"], "隋与东、西突厥和战不定。"),
            ("tuyuhun", "吐谷浑", "neighbor", ["tuyuhun"], None),
        ),
    },
    "tang": {
        "view": [70, 16, 136, 53],
        "units": units(
            ("tang", "唐（开元十五道）", "core",
             QIN + ["gs_hexi", "hi", "yn_e"],
             "开元、天宝之际的唐朝本部，以十五道为纲。"),
            ("anxi", "安西都护府（羁縻，示意）", "protectorate", ["xj_tarim"],
             "安西四镇（龟兹、于阗、疏勒、碎叶或焉耆）一带，并非内地式的州县。"),
            ("beiting", "北庭都护府（羁縻，示意）", "protectorate", ["xj_hami", "xj_north"],
             "天山北路一带的羁縻统治。"),
            ("anbei", "安北都护府（羁縻，示意）", "protectorate", ["mn", "nm"],
             "漠北羁縻府州，控制强弱随时期变化，故以浅色表示。"),
            ("andong", "安东都护府（羁縻，示意）", "protectorate", ["ln_e", "jl", "lelang"],
             "辽东至朝鲜北部一带的羁縻机构。"),
            ("annan", "安南都护府（羁縻，示意）", "protectorate", ["jiaozhi"],
             "今越南北部，治宋平（今河内一带）。"),
            ("tubo", "吐蕃", "neighbor", ["xz", "qh", "sc_w"], "青藏高原上的吐蕃政权，与唐和战不定。"),
            ("nanzhao", "南诏", "neighbor", ["nanzhao"], "洱海一带兴起，后与唐时附时叛。"),
        ),
        "divisions": TANG_DAO,
    },
    "wudai": {
        "view": [97, 18, 132, 46],
        "units": units(
            ("zhou", "后周", "core",
             ["ha", "sd", "sn", "gs_e", "he_s", "js_n", "ah_n", "hb_n"],
             "五代最后一个中原王朝，都开封。", "#6b4a3e"),
            ("beihan", "北汉", "core", ["sx"], "据河东，依附契丹。", "#7a6a55"),
            ("liao", "辽（契丹）", "neighbor", ["mn", "nm", "ln", "jl", "yanyun"],
             "已据燕云十六州。", "#2c5d8a"),
            ("nantang", "南唐", "core", ["js_s", "js_m", "ah_s", "ah_m", "jx"], "都金陵。", "#2e6b5e"),
            ("wuyue", "吴越", "core", ["zj", "sh"], "都杭州。", "#3a6e9e"),
            ("nanhan", "南汉", "core", ["gd", "gx", "hi"], "都兴王府（广州）。", "#8b6914"),
            ("houshu", "后蜀", "core", ["sc", "cq", "sn_han"], "都成都。", "#4a5a6b"),
            ("nanping", "南平（荆南）", "core", ["hb_s"], "都江陵。", "#5d4a6b"),
            ("chu", "湖南（楚/武平）", "core", ["hn"], "都潭州。", "#8a5a3c"),
            ("min", "闽地残部", "core", ["fj"], "闽亡后仍有清源军等地方势力。", "#a0522d"),
        ),
    },
    "beisong": {
        "view": [80, 18, 135, 52],
        "units": units(
            ("song", "北宋", "core",
             ["ha", "sd", "he_s", "sx", "sn", "gs_e", "sc", "cq", "hb", "hn", "jx", "ah", "js", "sh", "zj", "fj", "gd", "gx", "gz", "hi"],
             "都开封。燕云十六州在辽，河西与河套属西夏。", "#2c5d8a"),
            ("liao", "辽", "neighbor", ["mn", "nm", "ln", "jl", "hl", "yanyun"],
             "契丹所建，据有蒙古高原东部、东北与燕云。", "#4b6b2e"),
            ("xixia", "西夏", "neighbor", ["xixia"], "党项所建，都兴庆府（今银川一带）。", "#b8862b"),
            ("dali", "大理", "neighbor", ["nanzhao", "yn"], "都大理，据今云南。", "#2e6b5e"),
            ("tubo", "吐蕃诸部", "neighbor", ["xz", "qh"], "吐蕃分裂后的诸部，不是统一政权。"),
        ),
        "divisions": SONG_LU,
    },
    "nansong": {
        "view": [80, 18, 135, 52],
        "units": units(
            ("song", "南宋", "core",
             ["js_s", "js_m", "sh", "zj", "fj", "ah_s", "ah_m", "jx", "hn", "hb_s", "gd", "gx", "gz", "hi", "sc", "cq", "sn_han"],
             "绍兴和议后，大致以淮水—大散关为界，都临安。", "#3a6e9e"),
            ("jin", "金", "neighbor",
             ["ha", "sd", "he", "sx", "sn_guan", "sn_bei", "gs_e", "bj", "tj", "ln", "jl", "hl", "nm", "js_n", "ah_n", "hb_n"],
             "女真所建，都中都（今北京一带），据有淮河以北与东北。", "#8b1e1e"),
            ("xixia", "西夏", "neighbor", ["xixia"], None, "#b8862b"),
            ("dali", "大理", "neighbor", ["nanzhao", "yn"], None, "#2e6b5e"),
            ("tubo", "吐蕃诸部", "neighbor", ["xz", "qh"], None),
        ),
    },
    "yuan": {
        "view": [68, 16, 138, 56],
        "units": units(
            ("yuan", "元", "core",
             ["ha", "sd", "he", "sx", "sn", "gs", "nx", "sc", "cq", "hb", "hn", "jx", "ah", "js", "sh", "zj", "fj",
              "gd", "gx", "gz", "bj", "tj", "hi", "yn", "ln", "jl", "hl", "nm", "mn", "xz", "qh", "xj_hami", "tw"],
             "以大都为都的元朝本部：汉地、蒙古、吐蕃、云南、东北等。西北其他汗国（察合台、伊利、金帐）不在本图作为元朝直接行政区绘出。"),
            ("chagatai", "察合台汗国（示意）", "neighbor", ["xj_tarim", "xj_north"],
             "天山与中亚一带的蒙古汗国，与元朝既有联系也有对峙，不是行省。"),
            ("goryeo", "高丽（征东行省，名义）", "protectorate", ["kp", "kr"],
             "征东行省多属名义，高丽仍是属国，故以浅色表示。"),
        ),
        "divisions": YUAN_SHENG,
    },
    "ming": {
        "view": [97, 17, 132, 45],
        "units": units(
            ("ming", "明", "core",
             ["ha", "sd", "he", "sx", "sn", "gs", "nx", "sc", "cq", "hb", "hn", "jx", "ah", "js", "sh", "zj", "fj",
              "gd", "gx", "gz", "bj", "tj", "hi", "yn", "ln", "qh"],
             "万历前后的两京十三布政使司，加上辽东都司等。永乐一度设置的交趾布政司、奴儿干都司此时已不存在。"),
            ("wusi", "乌斯藏、朵甘（示意）", "protectorate", ["xz"],
             "通过都司、僧官系统羁縻，不是内地式的布政使司。"),
            ("tatars", "蒙古各部", "neighbor", ["mn", "nm"], "北元之后的鞑靼、瓦剌等部。"),
        ),
        "divisions": MING_SI,
    },
    "qing": {
        "view": [70, 15, 138, 55],
        "units": units(
            ("qing", "清", "core",
             ["ha", "sd", "he", "sx", "sn", "gs", "nx", "sc", "cq", "hb", "hn", "jx", "ah", "js", "sh", "zj", "fj",
              "gd", "gx", "gz", "bj", "tj", "hi", "yn", "ln", "jl", "hl", "nm", "mn", "xz", "qh", "xj", "tw"],
             "约 1820 年的清朝疆域示意：内地十八省、东北将军辖区、蒙古、新疆、青海与西藏。此后西北、东北边界还有变动。"),
        ),
        "divisions": QING_SHENG,
    },
}


# Places (lon, lat, kind, periods or None=all imperial)
PLACES = [
    # capitals & major cities
    ("斟鄩", 112.62, 34.72, "site", ["xia"], "文献所记夏都之一，地望有争议，常与二里头联系讨论。"),
    ("阳城", 113.05, 34.45, "site", ["xia"], "文献所记禹都之一，地望有争议。"),
    ("二里头", 112.69, 34.70, "site", ["xia"], "二里头遗址，夏商考古的关键都邑性遗址。"),
    ("殷", 114.30, 36.13, "capital", ["shang"], "盘庚迁殷后的商都，今河南安阳殷墟。"),
    ("亳", 114.35, 34.38, "city", ["shang"], "商毫都之一，地望有西亳、南亳等说。"),
    ("镐京", 108.73, 34.23, "capital", ["xizhou"], "西周宗周，今西安西南。"),
    ("洛邑", 112.45, 34.62, "capital", ["xizhou", "chunqiu"], "成周洛邑，东周王城。"),
    ("临淄", 118.35, 36.83, "city", ["xizhou", "chunqiu", "zhanguo", "qin"], "齐都。"),
    ("曲阜", 116.99, 35.59, "city", ["xizhou", "chunqiu"], "鲁都。"),
    ("蓟", 116.39, 39.92, "city", ["xizhou", "chunqiu", "zhanguo"], "燕都。"),
    ("新郑", 113.74, 34.40, "city", ["chunqiu", "zhanguo"], "郑都，后为韩都。"),
    ("邯郸", 114.49, 36.61, "city", ["zhanguo", "qin"], "赵都。"),
    ("大梁", 114.35, 34.79, "city", ["zhanguo"], "魏都。"),
    ("郢", 112.18, 30.33, "city", ["chunqiu", "zhanguo"], "楚都纪南城一带。"),
    ("咸阳", 108.72, 34.35, "capital", ["zhanguo", "qin"], "秦都。"),
    ("雍", 107.39, 34.55, "city", ["xizhou", "chunqiu"], "春秋秦都。"),
    ("会稽", 120.58, 29.99, "city", ["chunqiu"], "越都附近。"),
    ("吴", 120.62, 31.31, "city", ["chunqiu", "qin"], "吴都，后为会稽郡治。"),
    ("成都", 104.06, 30.67, "capital", ["qin", "xihan", "xin", "donghan", "sanguo", "xijin", "nanbei", "sui", "tang", "wudai", "beisong", "nansong", "yuan", "ming", "qing"], "古蜀与历代西南重镇，蜀汉都城。"),
    ("番禺", 113.26, 23.13, "city", ["qin", "xihan", "tang", "ming", "qing"], "南海郡治，后为广州。"),
    ("长安", 108.95, 34.27, "capital", ["xihan", "xin", "sui", "tang"], "西汉、隋大兴、唐京师。"),
    ("洛阳", 112.45, 34.62, "capital", ["xihan", "donghan", "sanguo", "xijin", "sui", "tang"], "东周、东汉、曹魏、西晋及隋唐东都。"),
    ("建业", 118.78, 32.06, "capital", ["sanguo"], "孙吴都城，后称建康。"),
    ("建康", 118.78, 32.06, "capital", ["dongjin", "nanbei"], "东晋与南朝都城，今南京。"),
    ("平城", 113.30, 40.10, "capital", ["nanbei"], "北魏前期都城，今大同。"),
    ("开封", 114.35, 34.79, "capital", ["wudai", "beisong"], "后周与北宋都城东京。"),
    ("杭州", 120.17, 30.25, "capital", ["wudai", "beisong", "nansong", "yuan"], "吴越都城，后为南宋临安、元江浙行省治。"),
    ("临安", 120.17, 30.25, "capital", ["nansong"], "南宋行在。"),
    ("大都", 116.39, 39.92, "capital", ["yuan"], "元都，今北京。"),
    ("北京", 116.39, 39.92, "capital", ["ming", "qing"], "明永乐后京师、清京师。"),
    ("南京", 118.78, 32.06, "capital", ["ming"], "明初京师，迁都后为南京。"),
    ("兴庆府", 106.23, 38.49, "city", ["beisong", "nansong"], "西夏都城，今银川。"),
    ("上京临潢", 119.38, 43.97, "city", ["wudai", "beisong"], "辽上京附近示意位置。"),
    ("中都", 116.39, 39.92, "capital", ["nansong"], "金中都，今北京。"),
    ("和林", 102.85, 47.56, "city", ["yuan"], "岭北行省治所喀拉和林。"),
    # passes & strategic
    ("函谷关", 110.93, 34.62, "pass", ["qin", "xihan", "donghan"], "关中东门户。"),
    ("潼关", 110.25, 34.61, "pass", ["tang", "nansong"], "函谷以西的关隘。"),
    ("山海关", 119.75, 40.01, "pass", ["ming", "qing"], "蓟辽咽喉。"),
    ("玉门关", 93.87, 40.35, "pass", ["xihan", "tang"], "通西域门户之一。"),
    ("阳关", 94.06, 39.93, "pass", ["xihan"], "出敦煌通南道。"),
    ("嘉峪关", 98.22, 39.80, "pass", ["ming", "qing"], "明长城西端关城。"),
    ("剑门关", 105.52, 32.22, "pass", ["sanguo", "nansong"], "入蜀要隘。"),
    ("雁门关", 112.86, 39.18, "pass", ["xihan", "tang", "ming"], "山西北部关隘。"),
    ("居庸关", 116.08, 40.28, "pass", ["ming", "qing"], "京师北门。"),
    # western oases
    ("龟兹", 82.98, 41.72, "city", ["xihan", "tang"], "安西都护府常治之地，今库车。"),
    ("于阗", 79.95, 37.12, "city", ["xihan", "tang"], "今和田一带。"),
    ("疏勒", 76.04, 39.47, "city", ["xihan", "tang"], "今喀什。"),
    ("高昌", 89.18, 42.85, "city", ["xihan", "tang"], "今吐鲁番一带。"),
    ("楼兰", 89.90, 40.55, "city", ["xihan"], "罗布泊西北，后废弃。"),
    ("敦煌", 94.66, 40.14, "city", ["xihan", "tang"], "河西四郡之一。"),
    ("张掖", 100.45, 38.93, "city", ["xihan", "tang"], "河西要地。"),
    ("碎叶", 75.29, 42.89, "city", ["tang"], "安西四镇之一，今托克马克附近，位置为示意。"),
    # others
    ("龙编", 105.85, 21.08, "city", ["qin", "xihan", "tang"], "交趾/安南治所一带，今北宁、河内附近。"),
    ("乐浪", 125.75, 38.98, "city", ["xihan"], "汉乐浪郡治，今平壤附近，位置为示意。"),
    ("拉萨", 91.13, 29.65, "city", ["yuan", "ming", "qing"], "西藏主要政治中心。"),
    ("伊犁", 81.32, 43.92, "city", ["qing"], "伊犁将军驻地附近。"),
    ("盛京", 123.43, 41.80, "city", ["qing"], "今沈阳。"),
]


EXTRAS = {
    "qin": [
        {"id": "wall", "name": "秦长城（示意）", "kind": "wall",
         "geometry": {"type": "LineString", "coordinates": [
             [103.8, 35.4], [104.6, 36.4], [105.8, 37.3], [106.9, 37.9],
             [108.0, 38.3], [109.5, 38.6], [110.8, 40.6], [112.5, 41.0],
             [114.5, 41.1], [116.2, 40.6], [118.0, 40.8], [119.8, 41.3],
             [121.5, 41.4], [123.4, 41.2],
         ]}},
    ],
    "sui": [
        {"id": "canal", "name": "大运河（示意）", "kind": "canal",
         "geometry": {"type": "MultiLineString", "coordinates": [
             # 通济 + 江南：洛阳—汴—淮—扬州—镇江—杭州
             [[112.45, 34.62], [114.35, 34.79], [116.3, 34.3], [118.0, 33.7],
              [119.15, 33.50], [119.43, 32.39], [119.45, 32.20], [120.17, 30.25]],
             # 永济：洛阳—河北—涿郡
             [[112.45, 34.62], [113.8, 35.3], [115.0, 36.5], [116.3, 37.8],
              [116.8, 38.9], [116.4, 39.5]],
         ]}},
    ],
    "tang": [
        {"id": "canal", "name": "大运河（示意）", "kind": "canal",
         "geometry": {"type": "MultiLineString", "coordinates": [
             [[112.45, 34.62], [114.35, 34.79], [116.3, 34.3], [118.0, 33.7],
              [119.15, 33.50], [119.43, 32.39], [119.45, 32.20], [120.17, 30.25]],
             [[112.45, 34.62], [113.8, 35.3], [115.0, 36.5], [116.3, 37.8],
              [116.8, 38.9], [116.4, 39.5]],
         ]}},
    ],
}


def union_ids(REG, ids):
    geoms = []
    missing = []
    for i in ids:
        g = REG.get(i)
        if g is None or g.is_empty:
            missing.append(i)
            continue
        geoms.append(g)
    if missing:
        # not fatal; some optional ids
        pass
    if not geoms:
        return None
    u = unary_union(geoms)
    if not u.is_valid:
        u = u.buffer(0)
    return u


def build_period(REG, land, pid, spec):
    print(f"  period {pid}")
    units_out = []
    for u in spec.get("units", []):
        g = union_ids(REG, u["regions"])
        if g is None:
            print("    skip empty unit", u["id"])
            continue
        # clip to land so coasts follow NE coastline
        if land is not None:
            try:
                g = g.intersection(land)
            except Exception:
                g = g.buffer(0).intersection(land)
        g = clean(g, SIMPL_REG)
        js = geom_to_json(g, 0.008 if u["kind"] != "activity" else 0.002)
        if not js:
            print("    empty geom", u["id"])
            continue
        rec = {k: u[k] for k in ("id", "name", "kind") if k in u}
        if u.get("info"):
            rec["info"] = u["info"]
        if u.get("color"):
            rec["color"] = u["color"]
        rec["geometry"] = js
        units_out.append(rec)

    div_out = []
    for d in spec.get("divisions", []):
        g = union_ids(REG, d["regions"])
        if g is None:
            continue
        if land is not None:
            try:
                g = g.intersection(land)
            except Exception:
                g = g.buffer(0).intersection(land)
        g = clean(g, SIMPL_REG)
        js = geom_to_json(g, 0.006)
        if not js:
            continue
        rec = {k: d[k] for k in ("id", "name") if k in d}
        if d.get("seat"):
            rec["seat"] = d["seat"]
        if d.get("info"):
            rec["info"] = d["info"]
        rec["geometry"] = js
        # label point
        gg = shape(js)
        if not gg.is_empty:
            c = gg.representative_point()
            rec["label"] = [round(c.x, 3), round(c.y, 3)]
        div_out.append(rec)

    places = []
    for name, lon, lat, kind, periods, info in PLACES:
        if periods and pid not in periods:
            continue
        rec = {"name": name, "kind": kind, "lon": lon, "lat": lat}
        if info:
            rec["info"] = info
        places.append(rec)

    out = {
        "view": spec["view"],
        "units": units_out,
        "places": places,
    }
    if div_out:
        out["divisions"] = div_out
    if pid in EXTRAS:
        out["extras"] = EXTRAS[pid]
    return out


def svg_path(geom, project):
    parts = []
    for p in as_polys(geom):
        cmds = []
        for i, (x, y) in enumerate(p.exterior.coords):
            px, py = project(x, y)
            cmds.append(("M" if i == 0 else "L") + f"{px:.1f},{py:.1f}")
        if cmds:
            parts.append("".join(cmds) + "Z")
    return "".join(parts)


def write_thumb(pid, land, period, color):
    # simple equirectangular view
    x0, y0, x1, y1 = period["view"]
    # pad
    pad = 0.06
    dx, dy = (x1 - x0), (y1 - y0)
    x0 -= dx * pad
    x1 += dx * pad
    y0 -= dy * pad
    y1 += dy * pad
    W, H = 280, 200

    def project(lon, lat):
        return ((lon - x0) / (x1 - x0) * W, (y1 - lat) / (y1 - y0) * H)

    # clip land to view
    viewb = box(x0, y0, x1, y1)
    d_land = ""
    if land is not None:
        try:
            lg = clean(land.intersection(viewb), 0.08)
            if lg:
                d_land = svg_path(lg, project)
        except Exception:
            pass
    fills = []
    pal_n = ["#7a8a86", "#8a8470", "#6d7c6e", "#7c6e62"]
    ni = 0
    for u in period["units"]:
        try:
            g = shape(u["geometry"])
        except Exception:
            continue
        d = svg_path(g, project)
        if not d:
            continue
        if u["kind"] in ("core", "activity"):
            c = u.get("color") or color
            op = 0.82
        else:
            c = u.get("color") or pal_n[ni % len(pal_n)]
            ni += 1
            op = 0.45
        fills.append(f'<path d="{d}" fill="{c}" fill-opacity="{op}" stroke="#3a332c" stroke-width="0.6" stroke-opacity=".35"/>')
    svg = f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">
  <rect width="100%" height="100%" fill="#8eb8d0"/>
  <path d="{d_land}" fill="#f0d9a0" stroke="#7a5a2e" stroke-width="0.7"/>
  {"".join(fills)}
</svg>
'''
    (THUMBS / f"{pid}.svg").write_text(svg, encoding="utf-8")


ERA_COLOR = {
    "xia": "#7a6a55", "shang": "#8a5a3c", "xizhou": "#a0522d", "chunqiu": "#b5452f",
    "zhanguo": "#9c3b2a", "qin": "#2f2a26", "xihan": "#8b1e1e", "xin": "#6b5b4b",
    "donghan": "#a33a2a", "sanguo": "#5d4a6b", "xijin": "#4a5a6b", "dongjin": "#4a5a6b",
    "nanbei": "#3e5a5a", "sui": "#2e6b5e", "tang": "#c0392b", "wudai": "#6b4a3e",
    "beisong": "#2c5d8a", "nansong": "#3a6e9e", "yuan": "#4b6b2e", "ming": "#a8322d",
    "qing": "#b8862b",
}


def main():
    THUMBS.mkdir(parents=True, exist_ok=True)
    land = load_land()
    lakes, lakes_other = load_lakes()
    rivers = load_rivers()
    REG = load_admin()
    add_splits(REG)

    print("periods…")
    periods = {}
    used = set()
    for pid, spec in PERIODS.items():
        periods[pid] = build_period(REG, land, pid, spec)
        for u in spec.get("units", []):
            used.update(u["regions"])
        for d in spec.get("divisions", []):
            used.update(d["regions"])

    land_js = geom_to_json(land, 0.03)
    data = {
        "attribution": "海岸线、河流、湖泊与现代政区边界依据 Natural Earth（公有领域）数据简化绘制；各时期疆域与政区为据公开史料自行绘制的示意图，并非精确复原，也不是对谭其骧《中国历史地图集》原图的描摹。",
        "land": land_js,
        "lakes": lakes,
        "lakesOther": lakes_other,
        "rivers": rivers,
        "periods": periods,
    }
    js = "window.MAPDATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
    outp = OUT / "mapdata.js"
    outp.write_text(js, encoding="utf-8")
    print("wrote", outp, "bytes", outp.stat().st_size)

    print("thumbs…")
    for pid, pr in periods.items():
        write_thumb(pid, land, pr, ERA_COLOR.get(pid, "#7a6a55"))
    print("done, thumbs", len(list(THUMBS.glob("*.svg"))))


if __name__ == "__main__":
    main()
