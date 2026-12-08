
    (function () {
      "use strict";

      /* ================= 設定（閾値） ================= */
      var DEFAULT_TH = { windWarn: 5, windDanger: 8, gustWarn: 8, gustDanger: 12 };
      var TH = loadJSON("droneWxTh", null) || Object.assign({}, DEFAULT_TH);
      function loadJSON(key, fallback) {
        try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
        catch (e) { return fallback; }
      }
      function saveJSON(key, val) {
        try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
      }
      // level: 0=ok 1=warn 2=danger（風速と突風の悪い方を採用）
      function levelOf(wind, gust) {
        var lv = 0;
        if (wind != null) { if (wind >= TH.windDanger) lv = 2; else if (wind >= TH.windWarn) lv = Math.max(lv, 1); }
        if (gust != null) { if (gust >= TH.gustDanger) lv = 2; else if (gust >= TH.gustWarn) lv = Math.max(lv, 1); }
        return lv;
      }
      var LV_NAME = ["目安内", "注意", "危険"];
      var LV_CLASS = ["ok", "warn", "danger"];

      /* ================= 状態 ================= */
      var MODELS = [
        { id: "best_match", label: "統合" },
        { id: "jma_seamless", label: "JMA" },
        { id: "ecmwf_ifs025", label: "ECMWF" },
        { id: "gfs_seamless", label: "GFS" },
        { id: "icon_seamless", label: "ICON" }
      ];
      var state = {
        lat: 35.162593, lon: 137.434588, name: "TTF（豊田市足助地区）",
        locMode: "ttf",      // "geo"=現在地 / "ttf"=TTF / "other"=それ以外（ボタン色の判定用）
        data: {},            // modelId -> api response
        daily16: {},         // modelId -> daily16日分レスポンス（2週間表示用）
        dates: [],           // ["2026-11-29", ...]
        dateIdx: 0,
        range: "evening",
        favs: loadJSON("droneWxFavs", [])
      };

      /* URLパラメータ（?lat=&lng=&name=）があればその地点を初期表示にする */
      var urlParamLoc = false;
      try {
        var qs = new URLSearchParams(location.search);
        var qLat = parseFloat(qs.get("lat"));
        var qLng = parseFloat(qs.get("lng") || qs.get("lon"));
        if (!isNaN(qLat) && !isNaN(qLng) && Math.abs(qLat) <= 90 && Math.abs(qLng) <= 180) {
          state.lat = qLat; state.lon = qLng;
          urlParamLoc = true;
          state.locMode = (qLat === 35.162593 && qLng === 137.434588) ? "ttf" : "other";
          var qName = qs.get("name");
          state.name = qName ? qName.slice(0, 60) : "リンクで指定した地点";
        }
      } catch (e) {}

      var $ = function (id) { return document.getElementById(id); };
      function fmt(v, digits) {
        if (v == null || isNaN(v)) return "–";
        return Number(v).toFixed(digits == null ? 0 : digits);
      }
      function fmt1(v) { return fmt(v, 1); }
      var DIRS = ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東", "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"];
      function dirName(deg) { if (deg == null) return "–"; return DIRS[Math.round(deg / 22.5) % 16]; }
      var WX = { 0: "快晴", 1: "晴れ", 2: "晴れ時々曇り", 3: "曇り", 45: "霧", 48: "霧氷", 51: "弱い霧雨", 53: "霧雨", 55: "霧雨", 56: "着氷性霧雨", 57: "着氷性霧雨", 61: "小雨", 63: "雨", 65: "強い雨", 66: "着氷性の雨", 67: "着氷性の雨", 71: "小雪", 73: "雪", 75: "大雪", 77: "雪あられ", 80: "にわか雨", 81: "にわか雨", 82: "激しいにわか雨", 85: "にわか雪", 86: "にわか雪", 95: "雷雨", 96: "雷雨・雹", 99: "雷雨・雹" };
      function wxName(code) { return WX[code] || "—"; }
      /* ---- 天気アイコン（色付きインラインSVG・絵文字不使用） ---- */
      function wxCat(code) {
        if (code == null || isNaN(code)) return "unknown";
        if (code === 0) return "clear";
        if (code === 1) return "mostlyclear";
        if (code === 2) return "partly";
        if (code === 3) return "cloudy";
        if (code === 45 || code === 48) return "fog";
        if (code >= 51 && code <= 57) return "drizzle";
        if (code >= 61 && code <= 67) return "rain";
        if (code >= 71 && code <= 77) return "snow";
        if (code >= 80 && code <= 82) return "shower";
        if (code === 85 || code === 86) return "sshower";
        if (code === 95) return "thunder";
        if (code === 96 || code === 99) return "thunderhail";
        return "cloudy";
      }
      var SUN = '<circle cx="12" cy="12" r="4.6" fill="#fbbf24" stroke="#f59e0b" stroke-width="1.1"/><g stroke="#f59e0b" stroke-width="1.7" stroke-linecap="round"><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6"/></g>';
      var MOON = '<path d="M20 13.6A8.2 8.2 0 1 1 10.4 3.8a6.6 6.6 0 0 0 9.6 9.8Z" fill="#fde68a" stroke="#d97706" stroke-width="1.1" stroke-linejoin="round"/>';
      function cloudSVG(fill, dy) {
        return '<g transform="translate(0,' + (dy || 0) + ')"><path d="M7 19a4.2 4.2 0 1 1 .6-8.35A5.6 5.6 0 0 1 18.2 9.4 4.3 4.3 0 0 1 17.9 19Z" fill="' + fill + '" stroke="#64748b" stroke-width="1"/></g>';
      }
      function wxSVG(code, isDay, size) {
        size = size || 28;
        var cat = wxCat(code), inner = "";
        var sunSmall = '<g transform="translate(-4,-4) scale(0.62)">' + SUN + '</g>';
        var moonSmall = '<g transform="translate(-3.5,-3.5) scale(0.6)">' + MOON + '</g>';
        if (cat === "clear") inner = isDay ? SUN : MOON;
        else if (cat === "mostlyclear") inner = (isDay ? sunSmall : moonSmall) + cloudSVG("#e2e8f0", 2.5);
        else if (cat === "partly") inner = (isDay ? sunSmall : moonSmall) + cloudSVG("#cbd5e1", 2.5);
        else if (cat === "cloudy") inner = cloudSVG("#94a3b8", 0);
        else if (cat === "fog") inner = cloudSVG("#cbd5e1", -1.5) + '<g stroke="#94a3b8" stroke-width="1.6" stroke-linecap="round"><path d="M5 20h14M7 22.4h10"/></g>';
        else if (cat === "drizzle") inner = cloudSVG("#cbd5e1", -1.5) + '<g fill="#38bdf8"><circle cx="8.5" cy="20" r="1.1"/><circle cx="12.5" cy="21.4" r="1.1"/><circle cx="16.5" cy="20" r="1.1"/></g>';
        else if (cat === "rain") inner = cloudSVG("#94a3b8", -1.5) + '<g stroke="#2563eb" stroke-width="1.8" stroke-linecap="round"><path d="M8.5 19.5l-1 2.4M12.8 19.5l-1 2.4M17 19.5l-1 2.4"/></g>';
        else if (cat === "shower") inner = (isDay ? sunSmall : moonSmall) + cloudSVG("#94a3b8", 1) + '<g stroke="#2563eb" stroke-width="1.7" stroke-linecap="round"><path d="M9 20.4l-.8 2M14.5 20.4l-.8 2"/></g>';
        else if (cat === "snow" || cat === "sshower") inner = cloudSVG("#cbd5e1", -1.5) + '<g stroke="#38bdf8" stroke-width="1.3" stroke-linecap="round"><path d="M8.5 19.4v3M7 20.2l3 1.6M10 20.2l-3 1.6M16 19.4v3M14.5 20.2l3 1.6M17.5 20.2l-3 1.6"/></g>';
        else if (cat === "thunder") inner = cloudSVG("#94a3b8", -1.5) + '<path d="M13 18.6l-2.6 3.6h2l-1 2 3.4-3.9h-2.1l1.2-1.7Z" fill="#facc15" stroke="#eab308" stroke-width="0.7" stroke-linejoin="round"/>';
        else if (cat === "thunderhail") inner = cloudSVG("#94a3b8", -1.5) + '<path d="M11.5 18.6l-2.2 3.2h1.7l-.8 1.7 3-3.5h-1.8l1-1.4Z" fill="#facc15" stroke="#eab308" stroke-width="0.7" stroke-linejoin="round"/><g fill="#7dd3fc"><circle cx="17" cy="20" r="1.2"/><circle cx="18.6" cy="22.2" r="1"/></g>';
        else inner = cloudSVG("#cbd5e1", 0);
        return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" aria-hidden="true">' + inner + '</svg>';
      }
      function wxIconHTML(code, isDay, size) {
        return '<span class="wx-ico" role="img" aria-label="' + wxName(code) + '">' + wxSVG(code, isDay, size) + '</span>';
      }
      function isDayAt(model, idx, hourFallback) {
        var v = valAt(model, "is_day", idx);
        if (v != null) return v === 1 || v === true;
        if (hourFallback != null) return hourFallback >= 6 && hourFallback < 18;
        return true;
      }
      function dirArrowHTML(deg, size) {
        if (deg == null || isNaN(deg)) return "";
        size = size || 13;
        var rot = (deg + 180) % 360;
        return '<span class="dir-ico" style="transform:rotate(' + rot + 'deg)" title="風向 ' + Math.round(deg) + '°・吹く先"><svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24"><path d="M12 2.5 16.5 17 12 13.8 7.5 17Z" fill="currentColor"/></svg></span>';
      }
      function popBarHTML(pop) {
        if (pop == null || isNaN(pop)) return "";
        var pv = Math.max(0, Math.min(100, pop));
        return '<span class="popbar"><span class="popfill" style="width:' + pv + '%"></span></span>';
      }
      function dailyAt(model, field, dateStr) {
        if (!model || !model.daily || !model.daily.time) return null;
        var i = model.daily.time.indexOf(dateStr);
        if (i < 0 || !model.daily[field]) return null;
        var v = model.daily[field][i];
        return (v === undefined || v === null) ? null : v;
      }

      // 東京時間の「今」の日付・時刻キー
      function tokyoNow() {
        var parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
        var p = {};
        parts.forEach(function (x) { p[x.type] = x.value; });
        var hour = p.hour === "24" ? "00" : p.hour;
        return { date: p.year + "-" + p.month + "-" + p.day, hour: parseInt(hour, 10), minute: parseInt(p.minute, 10) };
      }

      function showError(msg) {
        var box = $("errBox");
        if (!msg) { box.style.display = "none"; box.textContent = ""; return; }
        box.style.display = "block"; box.textContent = msg;
      }

      /* ================= 予報取得 ================= */
      var HOURLY = "temperature_2m,precipitation_probability,precipitation,weather_code,is_day,wind_speed_10m,wind_gusts_10m,wind_direction_10m,wind_speed_80m,wind_direction_80m,visibility,cloud_cover";
      var DAILY = "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max";
      var MINUTELY = "temperature_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m,wind_gusts_10m";
      function fetchModel(modelId) {
        var url = "https://api.open-meteo.com/v1/forecast?latitude=" + state.lat.toFixed(4) + "&longitude=" + state.lon.toFixed(4) +
          "&hourly=" + HOURLY + "&daily=" + DAILY + "&minutely_15=" + MINUTELY +
          "&wind_speed_unit=ms&timezone=Asia%2FTokyo&forecast_days=3&models=" + modelId;
        return fetch(url).then(function (r) {
          if (!r.ok) throw new Error(modelId + " HTTP " + r.status);
          return r.json();
        });
      }
      /* 2週間表示用：dailyのみ16日分を別途取得（既存の時間別取得には影響させない）
         ※ wind_speed_unit=ms を必ず付ける（付けないとAPI既定の km/h で返り、値が約3.6倍になる） */
      function fetchDaily16(modelId) {
        var url = "https://api.open-meteo.com/v1/forecast?latitude=" + state.lat.toFixed(4) + "&longitude=" + state.lon.toFixed(4) +
          "&daily=" + DAILY + "&wind_speed_unit=ms&timezone=Asia%2FTokyo&forecast_days=16&models=" + modelId;
        return fetch(url).then(function (r) {
          if (!r.ok) throw new Error(modelId + " daily HTTP " + r.status);
          return r.json();
        });
      }
      function loadDaily16(seq) {
        var jobs = MODELS.map(function (m) {
          return fetchDaily16(m.id).then(
            function (json) { return { id: m.id, json: json }; },
            function () { return { id: m.id, json: null }; }
          );
        });
        Promise.all(jobs).then(function (results) {
          if (seq !== loadSeq) return;
          results.forEach(function (r) { if (r.json) state.daily16[r.id] = r.json; });
          renderTwoWeeks();
        });
      }

      function hourIndex(model, dateStr, hour) {
        var h = model && model.hourly; if (!h || !h.time) return -1;
        var key = dateStr + "T" + (hour < 10 ? "0" + hour : "" + hour) + ":00";
        return h.time.indexOf(key);
      }
      function valAt(model, field, idx) {
        if (!model || !model.hourly || idx < 0) return null;
        var arr = model.hourly[field];
        if (!arr) return null;
        var v = arr[idx];
        return (v === undefined || v === null) ? null : v;
      }

      var loadSeq = 0;
      function loadForecasts() {
        var seq = ++loadSeq;
        $("loadingMsg").style.display = "block";
        showError("");
        var jobs = MODELS.map(function (m) {
          return fetchModel(m.id).then(
            function (json) { return { id: m.id, json: json }; },
            function (err) { return { id: m.id, json: null, err: err }; }
          );
        });
        Promise.all(jobs).then(function (results) {
          if (seq !== loadSeq) return;
          $("loadingMsg").style.display = "none";
          state.data = {};
          var okCount = 0;
          results.forEach(function (r) { state.data[r.id] = r.json; if (r.json) okCount++; });
          if (okCount === 0) {
            showError("予報を取得できませんでした。電波の良い場所で「予報を更新」を押してください。");
            return;
          }
          var best = state.data["best_match"] || state.data["jma_seamless"];
          state.dates = [];
          if (best && best.hourly) {
            best.hourly.time.forEach(function (t) {
              var d = t.slice(0, 10);
              if (state.dates.indexOf(d) < 0) state.dates.push(d);
            });
          }
          var now = tokyoNow();
          var di = state.dates.indexOf(now.date);
          state.dateIdx = di >= 0 ? di : 0;
          var fa = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date());
          $("fetchedAt").textContent = fa;
          state.daily16 = {};
          renderAll();
          loadDaily16(seq);
        });
        loadJmaText();
      }

      /* ================= 描画 ================= */
      function renderAll() {
        renderHero();
        renderDaily();
        renderTwoWeeks();
        renderMinutely();
        renderDateTabs();
        renderCompare();
        renderFavs();
        if (typeof layerMode !== "undefined" && layerMode === "wind") {
          syncWindHourUI();
          if (!windField || windField.date !== state.dates[state.dateIdx]) fetchWindField();
        }
      }

      function currentHourRef() {
        var now = tokyoNow();
        var onToday = state.dates[state.dateIdx] === now.date;
        return { date: state.dates[state.dateIdx], hour: onToday ? now.hour : 19, isNow: onToday };
      }

      function renderHero() {
        var ref = currentHourRef();
        var best = state.data["best_match"];
        var idx = hourIndex(best, ref.date, ref.hour);
        var wind = valAt(best, "wind_speed_10m", idx);
        var gust = valAt(best, "wind_gusts_10m", idx);
        var dir = valAt(best, "wind_direction_10m", idx);
        var wind80 = valAt(best, "wind_speed_80m", idx);
        var dir80 = valAt(best, "wind_direction_80m", idx);
        var vis = valAt(best, "visibility", idx);
        var cloud = valAt(best, "cloud_cover", idx);
        var temp = valAt(best, "temperature_2m", idx);
        var pop = valAt(best, "precipitation_probability", idx);
        var code = valAt(best, "weather_code", idx);

        var md = ref.date.slice(5).replace("-", "/");
        $("heroWhen").textContent = (ref.isNow ? "現在の時間帯" : "選択日の目安") + " ・ " + md + " " + ref.hour + "時台（統合モデル）";
        $("heroWind").textContent = fmt1(wind);
        $("heroGust").textContent = fmt1(gust);
        $("heroDir").textContent = dirName(dir) + "の風" + (dir != null ? "（" + Math.round(dir) + "°）" : "");
        var arrow = $("heroDirArrow");
        if (dir != null) { arrow.style.transform = "rotate(" + (dir + 180) + "deg)"; } // 風が吹いてくる向き→吹く先
        $("heroWx").textContent = wxName(code);
        $("heroIcon").innerHTML = wxSVG(code, isDayAt(best, idx, ref.hour), 76);
        var cf = $("heroPopFill"); if (cf) cf.style.width = (pop == null ? 0 : Math.max(0, Math.min(100, pop))) + "%";
        $("heroCloudTop").textContent = fmt(cloud);
        $("heroVisTop").textContent = vis != null ? fmt1(vis / 1000) : "–";
        $("heroTemp").textContent = fmt1(temp);
        $("heroPop").textContent = fmt(pop);
        $("heroWind80").textContent = fmt1(wind80);
        $("heroDir80").textContent = dirName(dir80);
        $("heroVis").textContent = vis != null ? fmt1(vis / 1000) : "–";
        $("heroCloud").textContent = fmt(cloud);

        var lv = levelOf(wind, gust);
        var verdict = $("heroVerdict");
        verdict.className = "verdict " + LV_CLASS[lv];
        verdict.textContent = lv === 0 ? "判定：目安内（風は穏やか）" : lv === 1 ? "判定：注意（風が強め）" : "判定：危険（強風）";

        // モデル間のバラつき（同日同時刻）
        var winds = [];
        MODELS.forEach(function (m) {
          var v = valAt(state.data[m.id], "wind_speed_10m", hourIndex(state.data[m.id], ref.date, ref.hour));
          if (v != null) winds.push(v);
        });
        var note = "";
        if (winds.length >= 2) {
          var mx = Math.max.apply(null, winds), mn = Math.min.apply(null, winds);
          var diff = mx - mn;
          if (diff >= 2.5) {
            note = "<span class=\"badge-spread\">予報にバラつきあり</span> この時刻の風速はモデルにより " + fmt1(mn) + "〜" + fmt1(mx) + " m/s（差 " + fmt1(diff) + " m/s）。強い方の予報で計画するのが安全です。";
          } else {
            note = "この時刻の風速はモデル間で概ね一致（" + fmt1(mn) + "〜" + fmt1(mx) + " m/s、差 " + fmt1(diff) + " m/s）。";
          }
        }
        $("heroSpread").innerHTML = note;
      }

      function renderDaily() {
        var wrap = $("dailyGrid");
        if (!wrap) return;
        wrap.innerHTML = "";
        var best = state.data["best_match"];
        var now = tokyoNow();
        state.dates.slice(0, 3).forEach(function (d, i) {
          var code = dailyAt(best, "weather_code", d);
          var hi = dailyAt(best, "temperature_2m_max", d);
          var lo = dailyAt(best, "temperature_2m_min", d);
          var pop = dailyAt(best, "precipitation_probability_max", d);
          var wmax = dailyAt(best, "wind_speed_10m_max", d);
          if (code == null || hi == null) {
            // hourlyから集計（dailyが無いモデル/応答向けフォールバック）
            var hs = [], los = [], pops = [], noonCode = null, noonDay = true;
            for (var h = 0; h < 24; h++) {
              var ix = hourIndex(best, d, h);
              var tv = valAt(best, "temperature_2m", ix);
              if (tv != null) { hs.push(tv); los.push(tv); }
              var pv = valAt(best, "precipitation_probability", ix);
              if (pv != null) pops.push(pv);
              if (h === 12) { noonCode = valAt(best, "weather_code", ix); noonDay = isDayAt(best, ix, h); }
            }
            if (code == null) code = noonCode;
            if (hi == null && hs.length) hi = Math.max.apply(null, hs);
            if (lo == null && los.length) lo = Math.min.apply(null, los);
            if (pop == null && pops.length) pop = Math.max.apply(null, pops);
          }
          var dt = new Date(d + "T12:00:00+09:00");
          var wd = "日月火水木金土"[dt.getDay()];
          var dayLabel = d === now.date ? "今日" : i === 1 ? "明日" : i === 2 ? "明後日" : "";
          var b = document.createElement("button");
          b.type = "button";
          b.className = "daycard" + (i === state.dateIdx ? " on" : "");
          b.setAttribute("aria-label", d + " " + wxName(code));
          b.innerHTML =
            '<div class="dd">' + (dayLabel ? dayLabel + " " : "") + parseInt(d.slice(5, 7), 10) + "/" + parseInt(d.slice(8, 10), 10) + "（" + wd + "）</div>" +
            '<div style="display:flex;justify-content:center;margin-top:4px">' + wxIconHTML(code, true, 46) + "</div>" +
            '<div class="dw">' + wxName(code) + "</div>" +
            '<div class="temps"><span class="hi">' + fmt1(hi) + '℃</span> ／ <span class="lo">' + fmt1(lo) + '℃</span></div>' +
            '<div class="dpop"><span>降水確率 ' + fmt(pop) + '%' + (wmax != null ? ' ・ 最大風速 ' + fmt1(wmax) + 'm/s' : '') + '</span>' + popBarHTML(pop) + '</div>';
          b.addEventListener("click", function () {
            state.dateIdx = i; renderHero(); renderDaily(); renderDateTabs(); renderCompare();
            if (typeof layerMode !== "undefined" && layerMode === "wind") { syncWindHourUI(); fetchWindField(); }
          });
          wrap.appendChild(b);
        });
        if (!wrap.children.length) wrap.innerHTML = "<p class=\"small\">日別予報を取得できませんでした。</p>";
        renderTwoWeeks();
      }

      /* 向こう2週間：全モデルの daily 平均（その日にデータのあるモデルだけ） */
      function renderTwoWeeks() {
        var wrap = $("wkList");
        if (!wrap) return;
        var src = state.daily16["best_match"] || state.daily16["jma_seamless"] || state.daily16["ecmwf_ifs025"] || state.daily16["gfs_seamless"] || state.daily16["icon_seamless"];
        if (!src || !src.daily || !src.daily.time) {
          wrap.innerHTML = "<p class=\"small\">2週間予報を読み込み中…</p>";
          fitFcHeight();
          return;
        }
        var dates = src.daily.time.slice(0, 14);
        var now = tokyoNow();
        function avgOf(a) {
          if (!a.length) return null;
          var s = 0; a.forEach(function (v) { s += v; });
          return s / a.length;
        }
        wrap.innerHTML = "";
        var head = document.createElement("div");
        head.className = "wkhead";
        head.innerHTML = "<div>日付</div><div>天気</div><div>最高／最低</div><div>降水確率</div><div class=\"r\">最大風速</div>";
        wrap.appendChild(head);
        var any = false;
        dates.forEach(function (d, i) {
          var his = [], los = [], pops = [], winds = [], codes = [], bestCode = null, n = 0;
          MODELS.forEach(function (m) {
            var md = state.daily16[m.id];
            if (!md) return;
            var hi = dailyAt(md, "temperature_2m_max", d);
            var lo = dailyAt(md, "temperature_2m_min", d);
            var pp = dailyAt(md, "precipitation_probability_max", d);
            var ws = dailyAt(md, "wind_speed_10m_max", d);
            var cd = dailyAt(md, "weather_code", d);
            if (hi == null && lo == null && pp == null && ws == null && cd == null) return;
            n++;
            if (hi != null) his.push(hi);
            if (lo != null) los.push(lo);
            if (pp != null) pops.push(pp);
            if (ws != null) winds.push(ws);
            if (cd != null) { codes.push(cd); if (m.id === "best_match") bestCode = cd; }
          });
          if (!n) return;
          any = true;
          // 天気コードは最頻出（同数なら best_match 優先）
          var code = bestCode;
          if (codes.length) {
            var counts = {}, mx = 0;
            codes.forEach(function (c) { counts[c] = (counts[c] || 0) + 1; if (counts[c] > mx) mx = counts[c]; });
            var tied = [];
            codes.forEach(function (c) { if (counts[c] === mx && tied.indexOf(c) < 0) tied.push(c); });
            code = (bestCode != null && tied.indexOf(bestCode) >= 0) ? bestCode : tied[0];
          }
          var dt = new Date(d + "T12:00:00+09:00");
          var wd = "日月火水木金土"[dt.getDay()];
          var tag = d === now.date ? "今日" : i === 1 ? "明日" : "";
          var dayIdx = state.dates.indexOf(d);
          var row = document.createElement("div");
          row.className = "wkrow" + (dayIdx >= 0 ? " tap" : "");
          row.innerHTML =
            '<div class="wdate"><div class="wd1">' + parseInt(d.slice(5, 7), 10) + "/" + parseInt(d.slice(8, 10), 10) + "（" + wd + "）</div>" + (tag ? '<div class="wd2">' + tag + "</div>" : "") + "</div>" +
            '<div class="wwx">' + wxIconHTML(code, true, 26) + '<div class="wl"><div class="wname">' + wxName(code) + '</div><div class="tiny">' + n + "モデル平均</div></div></div>" +
            '<div class="wt"><span class="hi">' + fmt1(avgOf(his)) + '℃</span>／<span class="lo">' + fmt1(avgOf(los)) + "℃</span></div>" +
            '<div class="wp">' + fmt(avgOf(pops)) + "%" + popBarHTML(avgOf(pops)) + "</div>" +
            '<div class="ww mono">' + fmt1(avgOf(winds)) + " <small>m/s</small></div>";
          if (dayIdx >= 0) {
            row.setAttribute("role", "button");
            row.setAttribute("aria-label", d + " を表示");
            row.addEventListener("click", function () {
              state.dateIdx = dayIdx; renderHero(); renderDaily(); renderDateTabs(); renderCompare();
              if (typeof layerMode !== "undefined" && layerMode === "wind") { syncWindHourUI(); fetchWindField(); }
            });
          }
          wrap.appendChild(row);
        });
        if (!any) wrap.innerHTML = "<p class=\"small\">2週間予報を取得できませんでした。</p>";
        fitFcHeight();
      }

      function renderMinutely() {
        var row = $("minRow");
        row.innerHTML = "";
        var best = state.data["best_match"];
        if (!best || !best.minutely_15 || !best.minutely_15.time) {
          row.innerHTML = "<p class=\"small\">15分刻みデータを取得できませんでした。</p>";
          var nb0 = $("minNote"); if (nb0) nb0.hidden = true;
          fitFcHeight();
          return;
        }
        var now = tokyoNow();
        var nowKey = now.date + "T" + (now.hour < 10 ? "0" + now.hour : now.hour) + ":" + (now.minute < 15 ? "00" : now.minute < 30 ? "15" : now.minute < 45 ? "30" : "45");
        var times = best.minutely_15.time;
        var start = times.indexOf(nowKey);
        if (start < 0) {
          // 最も近い過去コマを探す
          start = 0;
          for (var i = 0; i < times.length; i++) { if (times[i] <= nowKey) start = i; }
        }
        var m15 = best.minutely_15;
        var cellsData = [];
        for (var k = start; k < Math.min(start + 9, times.length); k++) {
          var w = m15.wind_speed_10m ? m15.wind_speed_10m[k] : null;
          var g = m15.wind_gusts_10m ? m15.wind_gusts_10m[k] : null;
          var p = m15.precipitation ? m15.precipitation[k] : null;
          var lv = levelOf(w, g);
          var mCode = m15.weather_code ? m15.weather_code[k] : null;
          var mDay = m15.is_day ? (m15.is_day[k] === 1) : null;
          var mDir = m15.wind_direction_10m ? m15.wind_direction_10m[k] : null;
          var hh = parseInt(times[k].slice(11, 13), 10);
          var hIdx = hourIndex(best, times[k].slice(0, 10), hh);
          var mPop = m15.precipitation_probability ? m15.precipitation_probability[k] : null;
          if (mPop == null) mPop = valAt(best, "precipitation_probability", hIdx);
          if (mCode == null) {
            mCode = valAt(best, "weather_code", hIdx);
            if (mDay == null) mDay = isDayAt(best, hIdx, hh);
            if (mDir == null) mDir = valAt(best, "wind_direction_10m", hIdx);
          }
          if (mDay == null) mDay = true;
          cellsData.push({ time: times[k].slice(11, 16), p: p, pop: mPop, code: mCode, w: w, g: g });
          var rainPct = p == null ? 0 : Math.max(0, Math.min(100, p / 5 * 100));
          var cell = document.createElement("div");
          cell.className = "mincell lv-" + LV_CLASS[lv];
          cell.innerHTML =
            "<div class=\"t mono\">" + times[k].slice(11, 16) + "</div>" +
            '<div class="wx-top">' + wxIconHTML(mCode, mDay, 30) + "</div>" +
            "<div class=\"w mono\"><span class=\"dot " + LV_CLASS[lv] + "\"></span>" + fmt1(w) + " " + dirArrowHTML(mDir, 13) + "</div>" +
            "<div class=\"g\">" + wxName(mCode) + " ・ 突風 " + fmt1(g) + " m/s</div>" +
            "<div class=\"p\">降水 " + (p == null ? "–" : fmt(p, 1)) + " mm</div>" +
            '<div class="rainbar-mini"><i style="width:' + rainPct + '%"></i></div>';
          row.appendChild(cell);
        }
        if (!row.children.length) row.innerHTML = "<p class=\"small\">表示できる時間帯がありません。</p>";
        renderMinNote(cellsData);
        fitFcHeight();
      }

      /* 備考：15分コマの並びだけでは分からない「途中で変わりそうなこと」を文章化する */
      function buildMinNotes(cells) {
        var notes = [];
        if (!cells || cells.length < 2) return notes;
        var first = cells[0];
        function raining(c) { return c.p != null && c.p > 0; }

        // 雨の降り始め（最初のコマは降っておらず、途中で降り出す）
        var firstRain = -1;
        for (var i = 1; i < cells.length; i++) { if (raining(cells[i])) { firstRain = i; break; } }
        if (!raining(first) && firstRain > 0) {
          notes.push(cells[firstRain].time + "頃から雨が降り出す見込みです。");
        } else if (firstRain < 0 && first.pop != null) {
          // 雨量はまだ無いが降水確率が大きく上がる
          for (var j = 1; j < cells.length; j++) {
            if (cells[j].pop != null && cells[j].pop - first.pop >= 30) {
              notes.push(cells[j].time + "頃から降水確率が" + Math.round(cells[j].pop) + "%まで上がり、雨が降る可能性があります。");
              break;
            }
          }
        }
        // 雨の止み（降っていた雨が途中で止む）
        var lastRain = -1;
        for (var i2 = 0; i2 < cells.length; i2++) { if (raining(cells[i2])) lastRain = i2; }
        var rainStopNoted = false;
        if (lastRain >= 0 && lastRain < cells.length - 1) {
          notes.push(cells[lastRain + 1].time + "頃には雨が止む見込みです。");
          rainStopNoted = true;
        }

        // 天気カテゴリの変化（快晴→曇り、曇り→雨 など）
        var cat0 = wxCat(first.code);
        var rainNoted = notes.length > 0;
        var cat0Rain = (cat0 === "rain" || cat0 === "shower" || cat0 === "drizzle" || cat0 === "thunder" || cat0 === "thunderhail");
        for (var i3 = 1; i3 < cells.length; i3++) {
          if (cells[i3].code == null) continue;
          var catI = wxCat(cells[i3].code);
          if (catI === cat0 || catI === "unknown") continue;
          var isRainCat = (catI === "rain" || catI === "shower" || catI === "drizzle" || catI === "thunder" || catI === "thunderhail");
          var covered = (isRainCat && rainNoted) || (cat0Rain && catI === "cloudy" && rainStopNoted); // 雨の変化は上の雨ノートと重複する場合は省略
          if (!covered) {
            var phrase;
            if (isRainCat) phrase = "天気は" + wxName(cells[i3].code) + "に変わる見込みです。";
            else if (catI === "cloudy" && (cat0 === "clear" || cat0 === "mostlyclear" || cat0 === "partly")) phrase = "雲が増えて" + wxName(cells[i3].code) + "に変わる見込みです。";
            else if (catI === "partly" && (cat0 === "clear" || cat0 === "mostlyclear")) phrase = "雲が少し増える見込みです。";
            else if ((catI === "clear" || catI === "mostlyclear" || catI === "partly") && (cat0 === "cloudy" || cat0 === "rain" || cat0 === "shower" || cat0 === "drizzle")) phrase = "晴れ間が広がる見込みです。";
            else if (catI === "snow" || catI === "sshower") phrase = "雪に変わる見込みです。";
            else if (catI === "fog") phrase = "霧が出てくる見込みです。";
            else phrase = "天気は" + wxName(cells[i3].code) + "に変わる見込みです。";
            notes.push(cells[i3].time + "頃から" + phrase);
          }
          break;
        }

        // 風の強まり／弱まり（設定の注意・危険ラインを跨ぐ変化を優先）
        var lv0 = levelOf(first.w, first.g);
        var crossIdx = -1, crossLv = lv0;
        for (var i4 = 1; i4 < cells.length; i4++) {
          var lvI = levelOf(cells[i4].w, cells[i4].g);
          if (lvI > lv0) { crossIdx = i4; crossLv = lvI; break; }
        }
        if (crossIdx >= 0) {
          notes.push(cells[crossIdx].time + "頃から風が強まり、" + (crossLv === 2 ? "危険" : "注意") + "ラインを超える見込みです（風速 " + fmt1(cells[crossIdx].w) + " m/s・突風 " + fmt1(cells[crossIdx].g) + " m/s）。");
        } else {
          var maxG = null, maxGi = -1;
          cells.forEach(function (c, ix) { if (c.g != null && (maxG == null || c.g > maxG)) { maxG = c.g; maxGi = ix; } });
          if (maxG != null && first.g != null && maxGi > 0 && maxG - first.g >= 2) {
            notes.push("突風は" + cells[maxGi].time + "頃に最大で約" + fmt1(maxG) + " m/sまで強まる見込みです。");
          } else if (lv0 > 0) {
            for (var i5 = 1; i5 < cells.length; i5++) {
              if (levelOf(cells[i5].w, cells[i5].g) < lv0) {
                notes.push(cells[i5].time + "頃から風は弱まる見込みです。");
                break;
              }
            }
          }
        }
        return notes.slice(0, 3);
      }

      function renderMinNote(cells) {
        var box = $("minNote"), body = $("minNoteBody");
        if (!box || !body) return;
        if (!cells || cells.length < 2) { box.hidden = true; return; }
        var notes = buildMinNotes(cells);
        body.innerHTML = "";
        if (!notes.length) {
          var p = document.createElement("p");
          p.textContent = "この先2時間、天気・風とも大きな変化はなさそうです。";
          body.appendChild(p);
        } else if (notes.length === 1) {
          var p1 = document.createElement("p");
          p1.textContent = notes[0];
          body.appendChild(p1);
        } else {
          var ul = document.createElement("ul");
          ul.className = "minnote-list";
          notes.forEach(function (n) {
            var li = document.createElement("li");
            li.textContent = n;
            ul.appendChild(li);
          });
          body.appendChild(ul);
        }
        box.hidden = false;
      }

      function renderDateTabs() {
        var wrap = $("dateTabs");
        wrap.innerHTML = "";
        var now = tokyoNow();
        state.dates.forEach(function (d, i) {
          var b = document.createElement("button");
          b.type = "button";
          var label = d === now.date ? "今日" : "";
          var dt = new Date(d + "T12:00:00+09:00");
          var wd = "日月火水木金土"[dt.getDay()];
          b.textContent = (label ? label + " " : "") + (parseInt(d.slice(5, 7), 10)) + "/" + (parseInt(d.slice(8, 10), 10)) + "（" + wd + "）";
          if (i === state.dateIdx) b.className = "on";
          b.addEventListener("click", function () {
            state.dateIdx = i; renderHero(); renderDaily(); renderDateTabs(); renderCompare();
            if (typeof layerMode !== "undefined" && layerMode === "wind") { syncWindHourUI(); fetchWindField(); }
          });
          wrap.appendChild(b);
        });
      }

      function hoursForRange() {
        var hs = [];
        var from = state.range === "evening" ? 16 : state.range === "day" ? 6 : 0;
        var to = state.range === "evening" ? 22 : state.range === "day" ? 15 : 23;
        for (var h = from; h <= to; h++) hs.push(h);
        return hs;
      }

      function renderCompare() {
        var tbody = $("cmpBody");
        tbody.innerHTML = "";
        var date = state.dates[state.dateIdx];
        if (!date) return;
        var spreadHours = [];
        hoursForRange().forEach(function (h) {
          var tr = document.createElement("tr");
          if (h >= 18 && h <= 21) tr.className = "evening";
          var tdT = document.createElement("td");
          tdT.className = "tm mono";
          var bIdx0 = hourIndex(state.data["best_match"], date, h);
          tdT.innerHTML = "<div>" + h + "時</div>" +
            '<div class="tmwx">' + wxIconHTML(valAt(state.data["best_match"], "weather_code", bIdx0), isDayAt(state.data["best_match"], bIdx0, h), 22) + dirArrowHTML(valAt(state.data["best_match"], "wind_direction_10m", bIdx0), 13) + "</div>";
          tr.appendChild(tdT);
          var winds = [];
          MODELS.forEach(function (m) {
            var model = state.data[m.id];
            var idx = hourIndex(model, date, h);
            var w = valAt(model, "wind_speed_10m", idx);
            var g = valAt(model, "wind_gusts_10m", idx);
            if (w != null) winds.push(w);
            var wcode = valAt(model, "weather_code", idx);
            var wdir = valAt(model, "wind_direction_10m", idx);
            var td = document.createElement("td");
            td.className = "lv-" + LV_CLASS[levelOf(w, g)];
            td.innerHTML = '<div class="cellwx">' + wxIconHTML(wcode, isDayAt(model, idx, h), 20) + "</div>" +
              "<span class=\"mono\">" + fmt1(w) + "</span> " + dirArrowHTML(wdir, 12) + "<span class=\"g mono\">突 " + fmt1(g) + " ・ " + wxName(wcode) + "</span>";
            tr.appendChild(td);
          });
          var tdD = document.createElement("td");
          tdD.className = "diff mono";
          if (winds.length >= 2) {
            var diff = Math.max.apply(null, winds) - Math.min.apply(null, winds);
            tdD.textContent = fmt1(diff);
            if (diff >= 2.5) { tdD.classList.add("hot"); tr.classList.add("spreadrow"); spreadHours.push(h); }
          } else tdD.textContent = "–";
          tr.appendChild(tdD);
          tbody.appendChild(tr);
        });
        $("cmpNote").textContent = spreadHours.length
          ? "⚠ " + spreadHours.join("時・") + "時はモデル間で風速の差が2.5m/s以上あります。「バラつき」列が赤い時刻は、強い方の予報を前提に判断してください。"
          : "表示中の時間帯は、モデル間で大きな食い違いはありません（風速の差はすべて2.5m/s未満）。";

        // 詳細グリッド（統合モデル・選択日の19時台＝ショー想定）
        var best = state.data["best_match"];
        var refH = 19;
        var idx = hourIndex(best, date, refH);
        var dCode = valAt(best, "weather_code", idx);
        var dPop = valAt(best, "precipitation_probability", idx);
        var dDir = valAt(best, "wind_direction_10m", idx);
        var items = [
          ["19時台 天気", wxName(dCode), wxIconHTML(dCode, isDayAt(best, idx, refH), 30)],
          ["19時台 風向", dirName(dDir), dirArrowHTML(dDir, 20)],
          ["19時台 気温", fmt1(valAt(best, "temperature_2m", idx)) + " ℃", ""],
          ["19時台 降水確率", fmt(dPop) + " %", popBarHTML(dPop)],
          ["19時台 降水量", fmt(valAt(best, "precipitation", idx), 1) + " mm", ""],
          ["19時台 視程", (function () { var v = valAt(best, "visibility", idx); return v == null ? "–" : fmt1(v / 1000) + " km"; })(), ""],
          ["19時台 雲量", fmt(valAt(best, "cloud_cover", idx)) + " %", ""]
        ];
        var grid = $("detailGrid");
        grid.innerHTML = "";
        items.forEach(function (it) {
          var d = document.createElement("div");
          d.className = "cell";
          d.innerHTML = "<div class=\"k\"></div>" + (it[2] ? '<div style="margin:3px 0">' + it[2] + "</div>" : "") + "<div class=\"v\"></div>";
          d.querySelector(".k").textContent = it[0];
          d.querySelector(".v").textContent = it[1];
          grid.appendChild(d);
        });
      }

      /* 範囲タブ */
      Array.prototype.forEach.call(document.querySelectorAll("#rangeTabs button"), function (b) {
        b.addEventListener("click", function () {
          state.range = b.getAttribute("data-range");
          Array.prototype.forEach.call(document.querySelectorAll("#rangeTabs button"), function (x) { x.classList.toggle("on", x === b); });
          renderCompare();
        });
      });

      /* ================= 予報タブ（この先2時間／向こう3日／向こう2週間・横スライド） ================= */
      var fcIdx = 0;
      var fcHideTimer = null;
      /* コンテナの高さをアクティブなパネルに合わせる（CSS transitionで滑らかに追随） */
      function fitFcHeight() {
        var vp = $("fcViewport"), track = $("fcTrack");
        if (!vp || !track || !track.children[fcIdx]) return;
        vp.style.height = track.children[fcIdx].offsetHeight + "px";
      }
      function setFcTab(idx) {
        fcIdx = idx;
        var track = $("fcTrack");
        if (!track) return;
        Array.prototype.forEach.call(document.querySelectorAll("#fcTabs button"), function (b) {
          var on = parseInt(b.getAttribute("data-fc"), 10) === idx;
          b.classList.toggle("on", on);
          b.setAttribute("aria-selected", on ? "true" : "false");
        });
        /* スライド先のパネルは先に見える状態にしてから動かす */
        if (track.children[idx]) track.children[idx].style.visibility = "";
        track.style.transform = "translateX(" + (-idx * 100) + "%)";
        fitFcHeight();
        /* スライド完了後に非アクティブなパネルを隠す（見た目には影響しない） */
        if (fcHideTimer) clearTimeout(fcHideTimer);
        fcHideTimer = setTimeout(function () {
          for (var i = 0; i < track.children.length; i++) {
            track.children[i].style.visibility = i === fcIdx ? "" : "hidden";
            track.children[i].setAttribute("aria-hidden", i === fcIdx ? "false" : "true");
          }
        }, 420);
      }
      Array.prototype.forEach.call(document.querySelectorAll("#fcTabs button"), function (b) {
        b.addEventListener("click", function () { setFcTab(parseInt(b.getAttribute("data-fc"), 10) || 0); });
      });
      window.addEventListener("resize", fitFcHeight);
      setFcTab(0);

      /* ================= 気象庁 文章予報（任意・失敗時は隠す） ================= */
      var PREFS = [
        [43.06, 141.35, "016000", "北海道"], [40.82, 140.74, "020000", "青森県"], [39.70, 141.15, "030000", "岩手県"],
        [38.27, 140.87, "040000", "宮城県"], [39.72, 140.10, "050000", "秋田県"], [38.24, 140.36, "060000", "山形県"],
        [37.75, 140.47, "070000", "福島県"], [36.34, 140.45, "080000", "茨城県"], [36.57, 139.88, "090000", "栃木県"],
        [36.39, 139.06, "100000", "群馬県"], [35.86, 139.65, "110000", "埼玉県"], [35.60, 140.12, "120000", "千葉県"],
        [35.69, 139.69, "130000", "東京都"], [35.45, 139.64, "140000", "神奈川県"], [37.90, 139.06, "150000", "新潟県"],
        [36.70, 137.21, "160000", "富山県"], [36.59, 136.63, "170000", "石川県"], [36.07, 136.22, "180000", "福井県"],
        [35.66, 138.57, "190000", "山梨県"], [36.65, 138.18, "200000", "長野県"], [35.39, 136.72, "210000", "岐阜県"],
        [34.98, 138.38, "220000", "静岡県"], [35.18, 136.91, "230000", "愛知県"], [34.73, 136.51, "240000", "三重県"],
        [35.00, 135.87, "250000", "滋賀県"], [35.02, 135.76, "260000", "京都府"], [34.69, 135.50, "270000", "大阪府"],
        [34.69, 135.18, "280000", "兵庫県"], [34.69, 135.83, "290000", "奈良県"], [34.23, 135.17, "300000", "和歌山県"],
        [35.50, 134.24, "310000", "鳥取県"], [35.47, 133.05, "320000", "島根県"], [34.66, 133.92, "330000", "岡山県"],
        [34.40, 132.46, "340000", "広島県"], [34.19, 131.47, "350000", "山口県"], [34.07, 134.56, "360000", "徳島県"],
        [34.34, 134.04, "370000", "香川県"], [33.84, 132.77, "380000", "愛媛県"], [33.55, 133.53, "390000", "高知県"],
        [33.61, 130.42, "400000", "福岡県"], [33.25, 130.30, "410000", "佐賀県"], [32.75, 129.87, "420000", "長崎県"],
        [32.79, 130.74, "430000", "熊本県"], [33.24, 131.61, "440000", "大分県"], [31.91, 131.42, "450000", "宮崎県"],
        [31.56, 130.56, "460000", "鹿児島県"], [26.21, 127.68, "471000", "沖縄県"]
      ];
      function nearestPref(lat, lon) {
        var bestP = null, bestD = 1e18;
        PREFS.forEach(function (p) {
          var d = (p[0] - lat) * (p[0] - lat) + (p[1] - lon) * (p[1] - lon);
          if (d < bestD) { bestD = d; bestP = p; }
        });
        return bestP;
      }
      function loadJmaText() {
        var card = $("jmaTextCard");
        var pref = nearestPref(state.lat, state.lon);
        if (!pref) { card.hidden = true; return; }
        fetch("https://www.jma.go.jp/bosai/forecast/data/forecast/" + pref[2] + ".json")
          .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
          .then(function (json) {
            try {
              var ts = json[0].timeSeries[0];
              var area = ts.areas[0];
              var todayWx = area.weathers && area.weathers[0];
              var todayWind = area.winds && area.winds[0];
              if (!todayWx) { card.hidden = true; return; }
              $("jmaTextArea").textContent = pref[3] + "・" + (area.area && area.area.name ? area.area.name : "");
              $("jmaTextBody").textContent = "今日： " + todayWx.replace(/　/g, " ");
              $("jmaTextWind").textContent = todayWind ? "風： " + todayWind.replace(/　/g, " ") : "";
              card.hidden = false;
            } catch (e) { card.hidden = true; }
          })
          .catch(function () { card.hidden = true; });
      }

      /* ================= 地点変更 ================= */
      var TTF_LAT = 35.162593, TTF_LON = 137.434588;
      function isTTF(lat, lon) { return Math.abs(lat - TTF_LAT) < 1e-6 && Math.abs(lon - TTF_LON) < 1e-6; }
      /* 「現在地を使う」「TTF」ボタン：選択中の地点に対応する方だけを青（primary）にする */
      function updateLocBtns() {
        $("btnGeo").classList.toggle("primary", state.locMode === "geo");
        $("btnTTF").classList.toggle("primary", state.locMode === "ttf");
      }
      function setLocation(lat, lon, name, moveMap, mode) {
        state.lat = lat; state.lon = lon;
        if (name) state.name = name;
        state.locMode = mode || (isTTF(lat, lon) ? "ttf" : "other");
        updateLocBtns();
        $("locName").textContent = state.name;
        $("locMeta").textContent = lat.toFixed(4) + ", " + lon.toFixed(4);
        var mpn = $("mapPointName"); if (mpn) mpn.textContent = state.name;
        if (window.__marker) {
          window.__marker.setLatLng([lat, lon]);
          if (moveMap && window.__map) window.__map.setView([lat, lon], Math.max(window.__map.getZoom(), 10));
        }
        loadForecasts();
      }

      /* 現在地 */
      $("btnGeo").addEventListener("click", function () {
        if (!navigator.geolocation) { showError("このブラウザでは現在地が使えません。検索か地図で地点を指定してください。"); return; }
        showError("");
        navigator.geolocation.getCurrentPosition(
          function (pos) { setLocation(pos.coords.latitude, pos.coords.longitude, "現在地", true, "geo"); },
          function () { showError("現在地を取得できませんでした。位置情報の許可を確認するか、検索・地図で指定してください。"); },
          { enableHighAccuracy: true, timeout: 12000 }
        );
      });
      /* TTF（フォールバックと同じ地点へ即切替） */
      $("btnTTF").addEventListener("click", function () {
        showError("");
        setLocation(35.162593, 137.434588, "TTF（豊田市足助地区）", true, "ttf");
      });
      $("btnReload").addEventListener("click", function () {
        loadForecasts(); loadRadarTimes();
        if (typeof layerMode !== "undefined" && layerMode === "wind") fetchWindField();
      });

      /* 検索（地名・施設名・住所・緯度経度） */
      /* 緯度経度の直接入力を判定する。"36.551549, 140.644597" / 空白区切り / 括弧つき / 全角入力に対応。
         1つ目の絶対値が90超で2つ目が90以内なら「経度, 緯度」とみなして入れ替える。数値ペアでなければ null。 */
      function parseLatLon(raw) {
        var s = String(raw)
          .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
          .replace(/．/g, ".").replace(/，/g, ",").replace(/[－ー―]/g, "-")
          .replace(/[()（）\[\]]/g, " ").trim();
        var m = s.match(/^(-?\d+(?:\.\d+)?)[,\s、]+(-?\d+(?:\.\d+)?)$/);
        if (!m) return null;
        var a = parseFloat(m[1]), b = parseFloat(m[2]);
        if (Math.abs(a) > 90 && Math.abs(b) <= 90) { var t = a; a = b; b = t; }
        return { lat: a, lon: b };
      }
      /* 座標へ直接移動。まず仮の名前で表示し、逆ジオコーディングで地名が取れたら差し替える */
      function goToCoords(lat, lon) {
        setLocation(lat, lon, "指定地点（" + lat.toFixed(4) + ", " + lon.toFixed(4) + "）", true);
        fetch("https://nominatim.openstreetmap.org/reverse?lat=" + lat + "&lon=" + lon + "&format=json&accept-language=ja&zoom=18")
          .then(function (r) { return r.json(); })
          .then(function (json) {
            if (!json) return;
            if (Math.abs(state.lat - lat) > 1e-9 || Math.abs(state.lon - lon) > 1e-9) return; /* 既に別の地点へ移動済み */
            var ad = json.address || {};
            var nm = json.name
              || [ad.suburb || ad.neighbourhood || ad.quarter || ad.road, ad.city || ad.town || ad.village || ad.county].filter(Boolean).join(" ")
              || (json.display_name ? json.display_name.split(",")[0] : "");
            if (!nm) return;
            state.name = nm;
            $("locName").textContent = nm;
            var mpn = $("mapPointName"); if (mpn) mpn.textContent = nm;
          })
          .catch(function () {});
      }
      $("searchForm").addEventListener("submit", function (ev) {
        ev.preventDefault();
        var q = $("searchInput").value.trim();
        if (!q) return;
        var box = $("searchResults");
        /* 緯度経度が入力されたら地名検索せずその座標へ直接移動する */
        var ll = parseLatLon(q);
        if (ll) {
          box.hidden = true; box.innerHTML = "";
          if (Math.abs(ll.lat) > 90 || Math.abs(ll.lon) > 180) {
            showError("座標が範囲外です。緯度は -90〜90、経度は -180〜180 で入力してください（例：36.551549, 140.644597）。");
            return;
          }
          showError("");
          goToCoords(ll.lat, ll.lon);
          return;
        }
        box.hidden = false;
        box.innerHTML = "<p class=\"small\">検索中…</p>";
        function showNotFound() {
          box.innerHTML = "";
          var p = document.createElement("p");
          p.className = "small";
          p.textContent = "見つかりませんでした。地名・住所・緯度経度（例：36.55, 140.64）で入力してください。";
          box.appendChild(p);
        }
        function searchOpenMeteo() {
          return fetch("https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(q) + "&count=5&language=ja&format=json")
            .then(function (r) { return r.json(); })
            .then(function (json) {
              return ((json && json.results) || []).map(function (it) {
                return { name: it.name, sub: [it.admin1, it.country].filter(Boolean).join("・"), lat: it.latitude, lon: it.longitude };
              });
            });
        }
        function searchNominatim() {
          return fetch("https://nominatim.openstreetmap.org/search?q=" + encodeURIComponent(q) + "&format=json&limit=5&accept-language=ja&addressdetails=1")
            .then(function (r) { return r.json(); })
            .then(function (list) {
              return (list || []).map(function (it) {
                var ad = it.address || {};
                var nm = it.name
                  || [ad.suburb || ad.neighbourhood || ad.quarter || ad.road, ad.city || ad.town || ad.village || ad.county].filter(Boolean).join(" ")
                  || it.display_name.split(",")[0];
                return { name: nm, sub: it.display_name, lat: parseFloat(it.lat), lon: parseFloat(it.lon) };
              });
            });
        }
        /* 住所らしい入力（都道府県・丁目・番地を含む）は住所検索に強い Nominatim を先に、
           それ以外は従来どおり Open-Meteo を先に試し、空なら他方へフォールバックする */
        var addressLike = /[都道府県]/.test(q) || /丁目|番地/.test(q);
        var first = addressLike ? searchNominatim : searchOpenMeteo;
        var second = addressLike ? searchOpenMeteo : searchNominatim;
        first().then(function (items) {
          if (items && items.length) { renderSearchResults(items); return null; }
          return second().then(function (items2) {
            if (items2 && items2.length) renderSearchResults(items2);
            else showNotFound();
          });
        }).catch(function () {
          second().then(function (items2) {
            if (items2 && items2.length) renderSearchResults(items2);
            else showNotFound();
          }).catch(function () { box.innerHTML = "<p class=\"small\">検索できませんでした。通信状態を確認してください。</p>"; });
        });
        function renderSearchResults(items) {
          box.innerHTML = "";
          items.forEach(function (it) {
            var b = document.createElement("button");
            b.type = "button";
            b.innerHTML = "<b></b> <span class=\"small\"></span>";
            b.querySelector("b").textContent = it.name;
            b.querySelector("span").textContent = it.sub || "";
            b.addEventListener("click", function () {
              box.hidden = true; box.innerHTML = "";
              setLocation(it.lat, it.lon, it.name, true);
            });
            box.appendChild(b);
          });
        }
      });

      /* お気に入り */
      /* リンクの宛先は公開版アプリの正規URL（このページ自身のアドレスは使わない） */
      var APP_PUBLIC_URL = "https://as-raikoh.github.io/drone-weather/";
      function favURL(f) {
        return APP_PUBLIC_URL + "?lat=" + Number(f.lat).toFixed(4) + "&lng=" + Number(f.lon).toFixed(4) + "&name=" + encodeURIComponent(f.name);
      }
      function fallbackCopyText(text) {
        try {
          var ta = document.createElement("textarea");
          ta.value = text;
          ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
          document.body.appendChild(ta);
          ta.select();
          var ok = document.execCommand("copy");
          document.body.removeChild(ta);
          return !!ok;
        } catch (e) { return false; }
      }
      /* トースト：ふわっと表示して約2秒でフェードアウト。再表示時はタイマーを張り直す */
      var toastTimer = null;
      function showToast(msg) {
        var t = $("copyToast");
        if (!t) return;
        t.textContent = msg;
        t.classList.remove("show");
        void t.offsetWidth; /* トランジションを再起動させる */
        t.classList.add("show");
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.classList.remove("show"); }, 2000);
      }
      function copyFavLink(f) {
        var url = favURL(f);
        function ok() { showToast("リンクがコピーされました"); }
        function ng() { showToast("コピーできませんでした"); }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(ok, function () {
            if (fallbackCopyText(url)) ok(); else ng();
          });
        } else if (fallbackCopyText(url)) { ok(); } else { ng(); }
      }
      /* お気に入りの名前をその場で編集する（座標は変更不可） */
      function startRenameFav(i, chip) {
        var f = state.favs[i];
        if (!f) return;
        chip.classList.add("editing");
        chip.innerHTML = "";
        var input = document.createElement("input");
        input.type = "text"; input.value = f.name; input.maxLength = 40;
        input.setAttribute("aria-label", "お気に入りの名前");
        var save = document.createElement("button");
        save.type = "button"; save.className = "primary"; save.textContent = "保存";
        var cancel = document.createElement("button");
        cancel.type = "button"; cancel.textContent = "キャンセル";
        function commit() {
          var v = input.value.trim();
          if (v) {
            state.favs[i].name = v.slice(0, 40);
            saveJSON("droneWxFavs", state.favs);
          }
          renderFavs();
        }
        save.addEventListener("click", commit);
        cancel.addEventListener("click", function () { renderFavs(); });
        input.addEventListener("keydown", function (e) {
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          else if (e.key === "Escape") { renderFavs(); }
        });
        chip.appendChild(input); chip.appendChild(save); chip.appendChild(cancel);
        input.focus();
        try { input.select(); } catch (e) {}
      }
      function renderFavs() {
        var wrap = $("favList");
        wrap.innerHTML = "";
        state.favs.forEach(function (f, i) {
          var chip = document.createElement("span");
          chip.className = "favchip";
          var b = document.createElement("button");
          b.type = "button"; b.textContent = f.name;
          b.addEventListener("click", function () { setLocation(f.lat, f.lon, f.name, true); });
          var ren = document.createElement("button");
          ren.type = "button"; ren.className = "ren iconbtn"; ren.title = "名前変更";
          ren.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>';
          ren.setAttribute("aria-label", "名前変更（" + f.name + "）");
          ren.addEventListener("click", function () { startRenameFav(i, chip); });
          var link = document.createElement("button");
          link.type = "button"; link.className = "del iconbtn"; link.title = "リンクをコピー";
          link.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
          link.setAttribute("aria-label", "リンクをコピー（" + f.name + "）");
          link.addEventListener("click", function () { copyFavLink(f); });
          var del = document.createElement("button");
          del.type = "button"; del.className = "del"; del.textContent = "×"; del.setAttribute("aria-label", f.name + " を削除");
          del.addEventListener("click", function () {
            state.favs.splice(i, 1); saveJSON("droneWxFavs", state.favs); renderFavs();
          });
          chip.appendChild(b); chip.appendChild(ren); chip.appendChild(link); chip.appendChild(del);
          wrap.appendChild(chip);
        });
      }
      /* 追加前に名前を確認・編集できる入力欄を出す */
      function openFavAdd() {
        var box = $("favAddBox");
        var lat = state.lat, lon = state.lon;
        box.hidden = false;
        box.innerHTML = "";
        var label = document.createElement("span");
        label.className = "small"; label.textContent = "保存する名前：";
        var input = document.createElement("input");
        input.type = "text"; input.maxLength = 40;
        input.value = state.name.length > 40 ? state.name.slice(0, 40) : state.name;
        input.setAttribute("aria-label", "お気に入りに保存する名前");
        var add = document.createElement("button");
        add.type = "button"; add.className = "primary"; add.textContent = "保存";
        var cancel = document.createElement("button");
        cancel.type = "button"; cancel.textContent = "キャンセル";
        function close() { box.hidden = true; box.innerHTML = ""; }
        function commit() {
          var exists = state.favs.some(function (f) { return Math.abs(f.lat - lat) < 0.001 && Math.abs(f.lon - lon) < 0.001; });
          if (exists) { close(); showError("この地点はすでにお気に入りにあります。"); return; }
          var v = input.value.trim();
          var name = (v || state.name).slice(0, 40);
          state.favs.push({ name: name, lat: lat, lon: lon });
          saveJSON("droneWxFavs", state.favs);
          close();
          renderFavs();
        }
        add.addEventListener("click", commit);
        cancel.addEventListener("click", close);
        input.addEventListener("keydown", function (e) {
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          else if (e.key === "Escape") { close(); }
        });
        box.appendChild(label); box.appendChild(input); box.appendChild(add); box.appendChild(cancel);
        input.focus();
        try { input.select(); } catch (e) {}
      }
      $("btnFav").addEventListener("click", function () {
        var exists = state.favs.some(function (f) { return Math.abs(f.lat - state.lat) < 0.001 && Math.abs(f.lon - state.lon) < 0.001; });
        if (exists) { showError("この地点はすでにお気に入りにあります。"); return; }
        showError("");
        openFavAdd();
      });

      /* ================= 設定 ================= */
      function fillSettings() {
        $("thWindWarn").value = TH.windWarn;
        $("thWindDanger").value = TH.windDanger;
        $("thGustWarn").value = TH.gustWarn;
        $("thGustDanger").value = TH.gustDanger;
      }
      fillSettings();
      $("btnSaveTh").addEventListener("click", function () {
        function num(id, fallback) { var v = parseFloat($(id).value); return isNaN(v) ? fallback : v; }
        TH = {
          windWarn: num("thWindWarn", DEFAULT_TH.windWarn),
          windDanger: num("thWindDanger", DEFAULT_TH.windDanger),
          gustWarn: num("thGustWarn", DEFAULT_TH.gustWarn),
          gustDanger: num("thGustDanger", DEFAULT_TH.gustDanger)
        };
        saveJSON("droneWxTh", TH);
        renderHero(); renderMinutely(); renderCompare();
      });
      $("btnResetTh").addEventListener("click", function () {
        TH = Object.assign({}, DEFAULT_TH);
        saveJSON("droneWxTh", TH);
        fillSettings();
        renderHero(); renderMinutely(); renderCompare();
      });

      /* ================= 地図＋レーダー ================= */
      var radarFrames = [];   // {basetime, validtime, urlTemplate|null, rainviewerPath}
      var radarIdx = 0;
      var radarLayer = null;
      var playing = false;
      var playTimer = null;

      function initMap() {
        if (!window.L) { $("radarSrc").textContent = "（地図ライブラリを読み込めませんでした）"; return; }
        var map = L.map("map", { tap: true }).setView([state.lat, state.lon], 10);
        window.__map = map;
        var baseLayers = {
          osm: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 18, attribution: "© OpenStreetMap contributors"
          }),
          esri: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
            maxZoom: 18, attribution: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community"
          }),
          gsi: L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png", {
            maxZoom: 18, attribution: "出典：国土地理院（地理院タイル）"
          }),
          gsiphoto: L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg", {
            maxZoom: 18, attribution: "出典：国土地理院（地理院タイル）"
          })
        };
        var curBase = baseLayers.gsiphoto.addTo(map);
        if (curBase.bringToBack) curBase.bringToBack();
        Array.prototype.forEach.call(document.querySelectorAll("#baseMapRow button"), function (b) {
          b.addEventListener("click", function () {
            var key = b.getAttribute("data-base");
            if (!baseLayers[key]) return;
            Array.prototype.forEach.call(document.querySelectorAll("#baseMapRow button"), function (x) { x.classList.toggle("on", x === b); });
            if (baseLayers[key] === curBase) return;
            map.removeLayer(curBase);
            curBase = baseLayers[key].addTo(map);
            if (curBase.bringToBack) curBase.bringToBack();
          });
        });
        var marker = L.marker([state.lat, state.lon], { draggable: true }).addTo(map);
        window.__marker = marker;
        marker.on("dragend", function () {
          var ll = marker.getLatLng();
          setLocation(ll.lat, ll.lng, "地図で指定した地点", false);
        });
        map.on("click", function (e) {
          setLocation(e.latlng.lat, e.latlng.lng, "地図で指定した地点", false);
        });
        var windMoveTimer = null;
        map.on("moveend", function () {
          if (layerMode !== "wind") return;
          clearTimeout(windMoveTimer);
          windMoveTimer = setTimeout(fetchWindField, 500);
        });
        map.on("resize", function () { if (windCanvas) sizeWindCanvas(); });
        loadRadarTimes();
      }

      function parseJmaTime(s) {
        // "202611291805" -> Date (JSTとして表示用にそのまま整形)
        return { hh: s.slice(8, 10), mm: s.slice(10, 12), md: s.slice(4, 6) + "/" + s.slice(6, 8) };
      }
      function frameLabel(f) {
        var t = parseJmaTime(f.validtime);
        return t.md + " " + t.hh + ":" + t.mm;
      }

      function loadRadarTimes() {
        Promise.all([
          fetch("https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N1.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }),
          fetch("https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N2.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        ]).then(function (pair) {
          var seen = {};
          var frames = [];
          pair[0].concat(pair[1]).forEach(function (f) {
            if (f && f.basetime && f.validtime && !seen[f.validtime]) { seen[f.validtime] = 1; frames.push(f); }
          });
          frames.sort(function (a, b) { return a.validtime < b.validtime ? -1 : 1; });
          // 過去は直近13コマ（約1時間）に絞る
          var now = tokyoNow();
          var nowKey = now.date.replace(/-/g, "") + (now.hour < 10 ? "0" + now.hour : now.hour) + (now.minute < 10 ? "0" + now.minute : now.minute);
          var past = frames.filter(function (f) { return f.validtime <= nowKey; });
          var future = frames.filter(function (f) { return f.validtime > nowKey; });
          radarFrames = past.slice(-13).concat(future.slice(0, 13)).map(function (f) {
            return { basetime: f.basetime, validtime: f.validtime, kind: "jma" };
          });
          $("radarSrc").textContent = "出典：気象庁 雨雲の動き（ナウキャスト）";
          setupRadarSlider(past.length ? Math.min(12, past.length - 1) : 0, nowKey);
        }).catch(function () {
          loadRainViewer();
        });
      }

      function loadRainViewer() {
        fetch("https://api.rainviewer.com/public/weather-maps.json")
          .then(function (r) { return r.json(); })
          .then(function (json) {
            var past = (json.radar && json.radar.past) || [];
            var nowF = (json.radar && json.radar.now) || [];
            var all = past.concat(nowF);
            radarFrames = all.map(function (f) {
              var d = new Date(f.time * 1000);
              var parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
              var p = {}; parts.forEach(function (x) { p[x.type] = x.value; });
              return { kind: "rv", path: f.path, label: p.month + "/" + p.day + " " + (p.hour === "24" ? "00" : p.hour) + ":" + p.minute, time: f.time };
            });
            $("radarSrc").textContent = "出典：RainViewer（気象庁タイル取得失敗時の予備・10分刻み）";
            setupRadarSlider(radarFrames.length - 1, null);
          })
          .catch(function () {
            $("radarSrc").textContent = "レーダーを取得できませんでした。";
          });
      }

      function setupRadarSlider(defaultIdx, nowKey) {
        var slider = $("radarSlider");
        slider.max = Math.max(0, radarFrames.length - 1);
        radarIdx = Math.min(defaultIdx, radarFrames.length - 1);
        if (radarIdx < 0) radarIdx = 0;
        slider.value = radarIdx;
        applyRadarFrame();
      }

      function applyRadarFrame() {
        var f = radarFrames[radarIdx];
        if (!f || !window.__map) return;
        var url;
        if (f.kind === "jma") {
          url = "https://www.jma.go.jp/bosai/jmatile/data/nowc/" + f.basetime + "/none/" + f.validtime + "/surf/hrpns/{z}/{x}/{y}.png";
          $("radarTime").textContent = frameLabel(f);
          var now = tokyoNow();
          var nowKey = now.date.replace(/-/g, "") + (now.hour < 10 ? "0" + now.hour : now.hour) + (now.minute < 10 ? "0" + now.minute : now.minute);
          var phase = $("radarPhase");
          if (f.validtime > nowKey) { phase.textContent = "予測"; phase.className = "phase future"; }
          else if (nowKey.slice(0, 12) === f.validtime.slice(0, 12)) { phase.textContent = "現在"; phase.className = "phase now"; }
          else { phase.textContent = "実況"; phase.className = "phase"; }
        } else {
          url = "https://tilecache.rainviewer.com" + f.path + "/256/{z}/{x}/{y}/2/1_1.png";
          $("radarTime").textContent = f.label;
          var phase2 = $("radarPhase");
          phase2.textContent = radarIdx === radarFrames.length - 1 ? "最新" : "過去";
          phase2.className = "phase";
        }
        if (radarLayer) { window.__map.removeLayer(radarLayer); radarLayer = null; }
        if (typeof layerMode === "undefined" || layerMode !== "wind") {
          radarLayer = L.tileLayer(url, { opacity: 0.65, maxNativeZoom: f.kind === "jma" ? 10 : 12, zIndex: 5 }).addTo(window.__map);
        }
        $("radarSlider").value = radarIdx;
      }

      $("radarSlider").addEventListener("input", function () {
        stopPlay();
        radarIdx = parseInt(this.value, 10) || 0;
        applyRadarFrame();
      });
      function stopPlay() {
        playing = false;
        if (playTimer) { clearInterval(playTimer); playTimer = null; }
        $("btnPlay").textContent = "▶ 再生";
      }
      $("btnPlay").addEventListener("click", function () {
        if (playing) { stopPlay(); return; }
        if (!radarFrames.length) return;
        playing = true;
        $("btnPlay").textContent = "⏸ 停止";
        playTimer = setInterval(function () {
          radarIdx = (radarIdx + 1) % radarFrames.length;
          applyRadarFrame();
        }, 700);
      });

      /* ================= 風の流れ（Windy風パーティクル） ================= */
      var layerMode = "radar";
      var windModel = "best_match";
      var windHour = null;              // 0-23（未設定時は当日=現在時／他日=19時）
      var windField = null;             // {date, lats[], lons[], hours[24]{u[][], v[][]}}
      var windFetchSeq = 0;
      var windCanvas = null, windCtx = null, windRaf = 0;
      var windAnimOn = false;
      var particles = [];
      var particleBudget = 0, particleTarget = 0;
      var frameEma = 16, frameCount = 0, lastFrameT = 0;
      var windPlaying = false, windPlayTimer = null;

      var WIND_MODEL_LABELS = { best_match: "統合モデル", ecmwf_ifs025: "ECMWF", gfs_seamless: "GFS" };
      var WIND_STOPS = [
        [0, 94, 178, 239], [2, 56, 182, 165], [4, 122, 199, 79], [6, 205, 220, 57],
        [8, 253, 216, 53], [11, 251, 140, 0], [15, 229, 57, 53], [20, 142, 36, 170]
      ];
      function windColor(spd) {
        var s = Math.max(0, spd);
        for (var i = 1; i < WIND_STOPS.length; i++) {
          if (s <= WIND_STOPS[i][0] || i === WIND_STOPS.length - 1) {
            var a = WIND_STOPS[i - 1], b = WIND_STOPS[i];
            var t = b[0] === a[0] ? 0 : Math.min(1, Math.max(0, (s - a[0]) / (b[0] - a[0])));
            return "rgba(" + Math.round(a[1] + (b[1] - a[1]) * t) + "," +
              Math.round(a[2] + (b[2] - a[2]) * t) + "," +
              Math.round(a[3] + (b[3] - a[3]) * t) + ",0.9)";
          }
        }
        return "rgba(94,178,239,0.9)";
      }

      function defaultWindHour() {
        var now = tokyoNow();
        return state.dates[state.dateIdx] === now.date ? now.hour : 19;
      }
      function syncWindHourUI() {
        if (windHour == null) windHour = defaultWindHour();
        $("windHourSlider").value = windHour;
        var date = state.dates[state.dateIdx];
        $("windHourLabel").textContent = date
          ? (parseInt(date.slice(5, 7), 10) + "/" + parseInt(date.slice(8, 10), 10) + " " + windHour + ":00")
          : windHour + ":00";
        updateWindStatus();
      }
      function updateWindStatus() {
        if (!windField) return;
        $("windStatus").textContent = "風の流れ表示中：" + (WIND_MODEL_LABELS[windModel] || windModel) + "／" +
          windField.date.slice(5).replace("-", "/") + " " + windHour + "時・地上10m（地図範囲の格子点を補間。線の色＝風速）";
      }

      function fetchWindField() {
        if (!window.__map || !window.L) return;
        var date = state.dates[state.dateIdx];
        if (!date) {
          $("windStatus").textContent = "予報データがまだないため、風の流れを表示できません。";
          return;
        }
        if (windHour == null) windHour = defaultWindHour();
        var seq = ++windFetchSeq;
        var b = window.__map.getBounds();
        var latPad = (b.getNorth() - b.getSouth()) * 0.25;
        var lonPad = (b.getEast() - b.getWest()) * 0.25;
        var north = b.getNorth() + latPad, south = b.getSouth() - latPad;
        var west = b.getWest() - lonPad, east = b.getEast() + lonPad;
        var COLS = 10, ROWS = 8;
        var lats = [], lons = [], latList = [], lonList = [];
        var r, c;
        for (r = 0; r < ROWS; r++) lats.push(north + (south - north) * r / (ROWS - 1));
        for (c = 0; c < COLS; c++) lons.push(west + (east - west) * c / (COLS - 1));
        for (r = 0; r < ROWS; r++) for (c = 0; c < COLS; c++) { latList.push(lats[r].toFixed(4)); lonList.push(lons[c].toFixed(4)); }
        $("windStatus").textContent = "風データを取得中…（" + date.slice(5).replace("-", "/") + "・" + (WIND_MODEL_LABELS[windModel] || windModel) + "）";
        var url = "https://api.open-meteo.com/v1/forecast?latitude=" + latList.join(",") + "&longitude=" + lonList.join(",") +
          "&hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=Asia%2FTokyo" +
          "&start_date=" + date + "&end_date=" + date + "&models=" + windModel;
        fetch(url).then(function (res) { if (!res.ok) throw new Error(res.status); return res.json(); })
          .then(function (json) {
            if (seq !== windFetchSeq) return;
            var list = Array.isArray(json) ? json : [json];
            if (list.length !== ROWS * COLS || !list[0].hourly) throw new Error("grid");
            var hourIdx = [];
            for (var h = 0; h < 24; h++) {
              hourIdx.push(list[0].hourly.time.indexOf(date + "T" + (h < 10 ? "0" + h : "" + h) + ":00"));
            }
            var hours = [];
            for (var hh = 0; hh < 24; hh++) {
              var U = [], V = [];
              for (var rr = 0; rr < ROWS; rr++) {
                U.push([]); V.push([]);
                for (var cc = 0; cc < COLS; cc++) {
                  var item = list[rr * COLS + cc];
                  var idx = hourIdx[hh];
                  var spd = idx >= 0 && item.hourly.wind_speed_10m ? item.hourly.wind_speed_10m[idx] : null;
                  var dir = idx >= 0 && item.hourly.wind_direction_10m ? item.hourly.wind_direction_10m[idx] : null;
                  var u = null, v = null;
                  if (spd != null && dir != null) {
                    var rad = dir * Math.PI / 180;
                    u = -spd * Math.sin(rad);
                    v = -spd * Math.cos(rad);
                  }
                  U[rr].push(u); V[rr].push(v);
                }
              }
              hours.push({ u: U, v: V });
            }
            windField = { date: date, lats: lats, lons: lons, hours: hours };
            updateWindStatus();
            resetParticles();
          })
          .catch(function () {
            if (seq !== windFetchSeq) return;
            windField = null;
            $("windStatus").textContent = "風データを取得できませんでした。通信状態を確認して、モデル切替・時刻変更・地点の再読み込みで再試行してください（雨雲レーダーはそのまま使えます）。";
          });
      }

      function sampleWind(lat, lon) {
        if (!windField || windHour == null) return null;
        var f = windField;
        var hf = f.hours[windHour];
        if (!hf) return null;
        var nl = f.lats.length, nc = f.lons.length;
        var fy = (f.lats[0] - lat) / (f.lats[0] - f.lats[nl - 1]) * (nl - 1);
        var fx = (lon - f.lons[0]) / (f.lons[nc - 1] - f.lons[0]) * (nc - 1);
        if (fx < 0 || fy < 0 || fx > nc - 1 || fy > nl - 1) return null;
        var x0 = Math.floor(fx), y0 = Math.floor(fy);
        var x1 = Math.min(x0 + 1, nc - 1), y1 = Math.min(y0 + 1, nl - 1);
        var tx = fx - x0, ty = fy - y0;
        function bil(arr) {
          var a = arr[y0][x0], bb = arr[y0][x1], cc = arr[y1][x0], d = arr[y1][x1];
          if (a == null || bb == null || cc == null || d == null) return null;
          return a * (1 - tx) * (1 - ty) + bb * tx * (1 - ty) + cc * (1 - tx) * ty + d * tx * ty;
        }
        var u = bil(hf.u), v = bil(hf.v);
        if (u == null || v == null) return null;
        return { u: u, v: v, spd: Math.sqrt(u * u + v * v) };
      }

      function ensureWindCanvas() {
        if (windCanvas || !window.__map) return;
        windCanvas = document.createElement("canvas");
        windCanvas.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;z-index:450;";
        $("map").appendChild(windCanvas);
        windCtx = windCanvas.getContext("2d");
        sizeWindCanvas();
      }
      function sizeWindCanvas() {
        if (!windCanvas || !window.__map) return;
        var size = window.__map.getSize();
        var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        windCanvas.width = Math.round(size.x * dpr);
        windCanvas.height = Math.round(size.y * dpr);
        windCanvas.style.width = size.x + "px";
        windCanvas.style.height = size.y + "px";
        windCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        particleTarget = Math.max(400, Math.min(1400, Math.round(size.x * size.y / 1000)));
        if (!particleBudget) particleBudget = particleTarget;
      }
      function spawnParticle() {
        var b = window.__map.getBounds();
        return {
          lat: b.getSouth() + Math.random() * (b.getNorth() - b.getSouth()),
          lon: b.getWest() + Math.random() * (b.getEast() - b.getWest()),
          age: 0, maxAge: 50 + Math.random() * 70
        };
      }
      function resetParticles() {
        particles = [];
        for (var i = 0; i < particleBudget; i++) {
          var p = spawnParticle();
          p.age = Math.floor(Math.random() * p.maxAge);
          particles.push(p);
        }
      }
      function windFrame(t) {
        if (!windAnimOn) return;
        windRaf = requestAnimationFrame(windFrame);
        if (!windCtx || !window.__map) return;
        var dt = lastFrameT ? Math.min(50, t - lastFrameT) : 16.7;
        lastFrameT = t;
        frameEma = frameEma * 0.95 + dt * 0.05;
        frameCount++;
        if (frameCount % 45 === 0) {
          if (frameEma > 27 && particleBudget > 350) particleBudget = Math.floor(particleBudget * 0.8);
          else if (frameEma < 15 && particleBudget < particleTarget) particleBudget = Math.min(particleTarget, particleBudget + 60);
        }
        var size = window.__map.getSize();
        var ctx = windCtx;
        ctx.globalCompositeOperation = "destination-in";
        ctx.fillStyle = "rgba(0,0,0,0.92)";
        ctx.fillRect(0, 0, size.x, size.y);
        ctx.globalCompositeOperation = "source-over";
        if (!windField) return;
        ctx.lineWidth = 1.4;
        ctx.lineCap = "round";
        /* 見かけ速度は画面ピクセル基準で決める：風速1m/sあたり16px/秒に比例（上限360px/秒）。
           地理座標ベースだと拡大するほど速く見えるため、移動量をピクセルで計算してから緯度経度へ戻す。
           これでどのズームでも「色（風速）と速さ」の対応が同じになり、弱風（水色）はゆっくり漂う。 */
        var frameSec = dt / 1000;
        while (particles.length < particleBudget) particles.push(spawnParticle());
        if (particles.length > particleBudget) particles.length = particleBudget;
        for (var i = 0; i < particles.length; i++) {
          var p = particles[i];
          var s = sampleWind(p.lat, p.lon);
          if (!s || p.age > p.maxAge) { particles[i] = spawnParticle(); continue; }
          var from = window.__map.latLngToContainerPoint([p.lat, p.lon]);
          var pxLen = Math.min(s.spd * 16, 360) * frameSec;
          var dx = 0, dy = 0;
          if (s.spd > 0.01) { dx = (s.u / s.spd) * pxLen; dy = -(s.v / s.spd) * pxLen; }
          var to = window.L.point(from.x + dx, from.y + dy);
          if (to.x < -20 || to.y < -20 || to.x > size.x + 20 || to.y > size.y + 20) { particles[i] = spawnParticle(); continue; }
          ctx.strokeStyle = windColor(s.spd);
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(to.x, to.y);
          ctx.stroke();
          var nll = window.__map.containerPointToLatLng(to);
          p.lat = nll.lat; p.lon = nll.lng; p.age++;
        }
      }
      function startWindAnim() {
        ensureWindCanvas();
        if (windCanvas) windCanvas.style.display = "";
        if (windAnimOn) return;
        windAnimOn = true;
        lastFrameT = 0;
        windRaf = requestAnimationFrame(windFrame);
      }
      function stopWindAnim() {
        windAnimOn = false;
        if (windRaf) cancelAnimationFrame(windRaf);
        windRaf = 0;
        if (windCtx && window.__map) {
          var s = window.__map.getSize();
          windCtx.clearRect(0, 0, s.x, s.y);
        }
        if (windCanvas) windCanvas.style.display = "none";
      }
      function stopWindPlay() {
        windPlaying = false;
        if (windPlayTimer) { clearInterval(windPlayTimer); windPlayTimer = null; }
        $("btnWindPlay").textContent = "▶ 時刻を進める";
      }

      function setLayerMode(mode) {
        layerMode = mode;
        Array.prototype.forEach.call(document.querySelectorAll("#layerTabs button"), function (x) {
          x.classList.toggle("on", x.getAttribute("data-layer") === mode);
        });
        var isWind = mode === "wind";
        $("radarCtl").style.display = isWind ? "none" : "";
        $("rainLegend").style.display = isWind ? "none" : "";
        $("windCtl").hidden = !isWind;
        $("windModelRow").hidden = !isWind;
        $("windStatus").hidden = !isWind;
        $("windLegend").hidden = !isWind;
        if (isWind) {
          stopPlay();
          if (radarLayer && window.__map) { window.__map.removeLayer(radarLayer); radarLayer = null; }
          syncWindHourUI();
          startWindAnim();
          fetchWindField();
        } else {
          stopWindPlay();
          stopWindAnim();
          applyRadarFrame();
        }
      }
      Array.prototype.forEach.call(document.querySelectorAll("#layerTabs button"), function (b) {
        b.addEventListener("click", function () { setLayerMode(b.getAttribute("data-layer")); });
      });
      Array.prototype.forEach.call(document.querySelectorAll("#windModelRow button"), function (b) {
        b.addEventListener("click", function () {
          windModel = b.getAttribute("data-wmodel");
          Array.prototype.forEach.call(document.querySelectorAll("#windModelRow button"), function (x) { x.classList.toggle("on", x === b); });
          fetchWindField();
        });
      });
      $("windHourSlider").addEventListener("input", function () {
        stopWindPlay();
        windHour = parseInt(this.value, 10) || 0;
        syncWindHourUI();
      });
      $("btnWindPlay").addEventListener("click", function () {
        if (windPlaying) { stopWindPlay(); return; }
        windPlaying = true;
        $("btnWindPlay").textContent = "⏸ 停止";
        windPlayTimer = setInterval(function () {
          windHour = ((windHour == null ? defaultWindHour() : windHour) + 1) % 24;
          syncWindHourUI();
        }, 1000);
      });

      /* ================= 起動 ================= */
      function applyLocLabels() {
        $("locName").textContent = state.name;
        $("locMeta").textContent = state.lat.toFixed(4) + ", " + state.lon.toFixed(4);
        var mp = $("mapPointName"); if (mp) mp.textContent = state.name;
      }
      function showGeoNote(msg) {
        var el = $("geoNote");
        if (!el) return;
        if (msg) { el.textContent = msg; el.hidden = false; } else { el.hidden = true; }
      }
      applyLocLabels();
      updateLocBtns();
      renderFavs();
      /* 初期地点：URLパラメータが最優先。なければ現在地の取得を試み、
         許可なし・失敗・8秒タイムアウト時は初期地点（TTF・豊田市足助地区）にフォールバックして小さく注記する */
      (function startLocation() {
        function startDefault(note) {
          if (note) showGeoNote(note);
          state.locMode = "ttf";
          updateLocBtns();
          loadForecasts();
          initMap();
        }
        if (urlParamLoc) { loadForecasts(); initMap(); return; }
        if (!navigator.geolocation) {
          startDefault("このブラウザでは現在地が使えないため、初期地点（TTF・豊田市足助地区）を表示しています。");
          return;
        }
        var settled = false;
        var timer = setTimeout(function () {
          if (settled) return;
          settled = true;
          startDefault("現在地を取得できなかったため、初期地点（TTF・豊田市足助地区）を表示しています。");
        }, 8000);
        try {
          navigator.geolocation.getCurrentPosition(
            function (pos) {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              state.lat = pos.coords.latitude;
              state.lon = pos.coords.longitude;
              state.name = "現在地";
              state.locMode = "geo";
              applyLocLabels();
              updateLocBtns();
              loadForecasts();
              initMap();
            },
            function () {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              startDefault("現在地の許可が得られなかったため、初期地点（TTF・豊田市足助地区）を表示しています。");
            },
            { enableHighAccuracy: true, timeout: 8000, maximumAge: 300000 }
          );
        } catch (e) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            startDefault("現在地を取得できなかったため、初期地点（TTF・豊田市足助地区）を表示しています。");
          }
        }
      })();
    })();
    