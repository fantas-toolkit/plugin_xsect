windyPlugin({
    name: 'crossSection',
    version: '1.0.0',
    author: 'Jessica',
    description: 'Cross section between two points with RH and wind barbs',
}, function () {

    const { map, store, interpolator, picker, utils, panel, rootScope } = windyAPI;

    // -----------------------------
    // STATE
    // -----------------------------
    let pointA = null;
    let pointB = null;
    let lineLayer = null;
    let currentModel = 'ecmwf';

    const levels = [1000, 925, 850, 700, 500, 300]; // hPa
    const rhColorRamp = [
        [0,  [255,255,255,255]],
        [10, [255,255,255,255]],
        [20, [255,255,255,255]],
        [30, [255,255,255,255]],
        [40, [255,255,255,255]],
        [50, [255,255,255,255]],
        [60, [230,255,240,255]],
        [70, [190,245,200,255]],
        [80, [140,220,160,255]],
        [90, [90,180,110,255]],
        [100,[50,130,70,255]]
    ];

    // -----------------------------
    // PANEL
    // -----------------------------
    const csPanel = panel({
        title: 'Cross Section',
        width: 700,
        height: 400
    });

    const container = document.createElement('div');
    container.style.display = 'flex';
    container.style.flexDirection = 'column';
    container.style.width = '100%';
    container.style.height = '100%';

    const controls = document.createElement('div');
    controls.style.display = 'flex';
    controls.style.flexDirection = 'row';
    controls.style.alignItems = 'center';
    controls.style.gap = '8px';
    controls.style.padding = '4px';

    const modelLabel = document.createElement('span');
    modelLabel.textContent = 'Model:';

    const modelSelect = document.createElement('select');
    modelSelect.style.padding = '2px 4px';

    // Fill model options from Windy store
    store.on('models', () => {
        const models = store.get('models') || [];
        modelSelect.innerHTML = '';
        models.forEach(m => {
            const opt = document.createElement('option');
            opt.value = m;
            opt.textContent = m.toUpperCase();
            if (m === 'ecmwf') opt.selected = true;
            modelSelect.appendChild(opt);
        });
    });

    modelSelect.addEventListener('change', () => {
        currentModel = modelSelect.value;
        store.set('model', currentModel);
    });

    const infoLabel = document.createElement('span');
    infoLabel.textContent = 'Click two points on the map to create a cross section.';

    controls.appendChild(modelLabel);
    controls.appendChild(modelSelect);
    controls.appendChild(infoLabel);

    const canvas = document.createElement('canvas');
    canvas.width = 700;
    canvas.height = 350;
    canvas.style.flex = '1 1 auto';

    container.appendChild(controls);
    container.appendChild(canvas);
    csPanel.append(container);

    // -----------------------------
    // MAP CONTROL BUTTON
    // -----------------------------
    rootScope.$broadcast('plugin', {
        name: 'crossSection',
        open: () => csPanel.show(),
        close: () => csPanel.hide()
    });

    // -----------------------------
    // MAP CLICK HANDLING
    // -----------------------------
    map.on('click', function (e) {
        const lat = e.latlng.lat;
        const lon = e.latlng.lng;
        handleClick(lat, lon);
    });

    function handleClick(lat, lon) {
        if (!pointA) {
            pointA = [lat, lon];
            infoLabel.textContent = 'First point selected. Click second point.';
        } else if (!pointB) {
            pointB = [lat, lon];
            infoLabel.textContent = 'Second point selected. Computing cross section...';
            drawLine(pointA, pointB);
            computeCrossSection(pointA, pointB);
        } else {
            // Reset and start again
            pointA = [lat, lon];
            pointB = null;
            if (lineLayer) {
                map.removeLayer(lineLayer);
                lineLayer = null;
            }
            infoLabel.textContent = 'First point selected. Click second point.';
        }
    }

    function drawLine(a, b) {
        if (lineLayer) {
            map.removeLayer(lineLayer);
        }
        lineLayer = L.polyline([a, b], { color: 'red', weight: 3 }).addTo(map);
    }

    // -----------------------------
    // CROSS SECTION COMPUTATION
    // -----------------------------
    async function computeCrossSection(a, b) {
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const nPoints = 50;
        const linePoints = getLinePoints(a, b, nPoints);

        const section = []; // [{dist, profiles: {level: {rh, u, v}}}, ...]

        // Ensure model is set
        store.set('model', currentModel);

        for (let i = 0; i < linePoints.length; i++) {
            const p = linePoints[i];
            const dist = i / (linePoints.length - 1); // 0-1 along section
            const profiles = {};

            for (let j = 0; j < levels.length; j++) {
                const level = levels[j];

                const rh = await interpolateField('rh', p.lat, p.lon, level);
                const u = await interpolateField('wind_u', p.lat, p.lon, level);
                const v = await interpolateField('wind_v', p.lat, p.lon, level);

                profiles[level] = { rh, u, v };
            }

            section.push({ dist, profiles });
        }

        renderCrossSection(ctx, section);
        infoLabel.textContent = 'Cross section computed.';
    }

    function getLinePoints(a, b, n) {
        const [lat1, lon1] = a;
        const [lat2, lon2] = b;
        const pts = [];
        for (let i = 0; i < n; i++) {
            const t = i / (n - 1);
            const lat = lat1 + t * (lat2 - lat1);
            const lon = lon1 + t * (lon2 - lon1);
            pts.push({ lat, lon });
        }
        return pts;
    }

    function interpolateField(field, lat, lon, level) {
        return new Promise(resolve => {
            interpolator.interpolate(
                { lat, lon, level, type: field },
                value => resolve(value)
            );
        });
    }

    // -----------------------------
    // RENDERING
    // -----------------------------
    function renderCrossSection(ctx, section) {
        const width = canvas.width;
        const height = canvas.height;

        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, width, height);

        // Axes margins
        const left = 60;
        const right = 10;
        const top = 20;
        const bottom = 40;

        const plotWidth = width - left - right;
        const plotHeight = height - top - bottom;

        // Log-pressure mapping
        const pMin = Math.min(...levels);
        const pMax = Math.max(...levels);

        function yFromPressure(p) {
            const lp = Math.log(p);
            const lpMin = Math.log(pMin);
            const lpMax = Math.log(pMax);
            const t = (lp - lpMin) / (lpMax - lpMin); // 0 at pMin, 1 at pMax
            return top + (1 - t) * plotHeight;
        }

        function xFromDist(d) {
            return left + d * plotWidth;
        }

        // Draw RH filled "contours" (simple cell shading between points/levels)
        for (let i = 0; i < section.length - 1; i++) {
            const s1 = section[i];
            const s2 = section[i + 1];

            for (let j = 0; j < levels.length - 1; j++) {
                const pLow = levels[j];
                const pHigh = levels[j + 1];

                const rh11 = s1.profiles[pLow].rh;
                const rh12 = s1.profiles[pHigh].rh;
                const rh21 = s2.profiles[pLow].rh;
                const rh22 = s2.profiles[pHigh].rh;

                const rhAvg = (rh11 + rh12 + rh21 + rh22) / 4;
                const color = rhToColor(rhAvg);

                ctx.fillStyle = color;
                const x1 = xFromDist(s1.dist);
                const x2 = xFromDist(s2.dist);
                const y1 = yFromPressure(pLow);
                const y2 = yFromPressure(pHigh);

                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y1);
                ctx.lineTo(x2, y2);
                ctx.lineTo(x1, y2);
                ctx.closePath();
                ctx.fill();
            }
        }

        // Draw wind barbs at each point/level
        ctx.strokeStyle = 'black';
        ctx.lineWidth = 1;

        for (let i = 0; i < section.length; i += 3) { // skip some for clarity
            const s = section[i];
            const x = xFromDist(s.dist);

            for (let j = 0; j < levels.length; j++) {
                const level = levels[j];
                const prof = s.profiles[level];
                const y = yFromPressure(level);

                drawWindBarb(ctx, x, y, prof.u, prof.v);
            }
        }

        // Axes
        ctx.strokeStyle = 'black';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(left, top);
        ctx.lineTo(left, top + plotHeight);
        ctx.lineTo(left + plotWidth, top + plotHeight);
        ctx.stroke();

        ctx.font = '12px sans-serif';
        ctx.fillStyle = 'black';
        ctx.textAlign = 'right';

        // Pressure labels
        for (let j = 0; j < levels.length; j++) {
            const p = levels[j];
            const y = yFromPressure(p);
            ctx.fillText(p + ' hPa', left - 5, y + 4);
        }

        ctx.textAlign = 'center';
        ctx.fillText('Distance along section', left + plotWidth / 2, height - 10);
    }

    function rhToColor(rh) {
        const v = Math.max(0, Math.min(100, rh));
        // Find two ramp points
        let lower = rhColorRamp[0];
        let upper = rhColorRamp[rhColorRamp.length - 1];

        for (let i = 0; i < rhColorRamp.length - 1; i++) {
            const a = rhColorRamp[i];
            const b = rhColorRamp[i + 1];
            if (v >= a[0] && v <= b[0]) {
                lower = a;
                upper = b;
                break;
            }
        }

        const t = (v - lower[0]) / (upper[0] - lower[0] || 1);
        const c1 = lower[1];
        const c2 = upper[1];

        const r = Math.round(c1[0] + t * (c2[0] - c1[0]));
        const g = Math.round(c1[1] + t * (c2[1] - c1[1]));
        const b = Math.round(c1[2] + t * (c2[2] - c1[2]));
        const a = Math.round(c1[3] + t * (c2[3] - c1[3]));

        return 'rgba(' + r + ',' + g + ',' + b + ',' + (a / 255) + ')';
    }

    // Simple wind barb (horizontal wind) at (x,y)
    function drawWindBarb(ctx, x, y, u, v) {
        const speed = Math.sqrt(u*u + v*v);
        const dirRad = Math.atan2(u, v); // rotate so barb points into wind

        const len = 20;
        const dx = len * Math.sin(dirRad);
        const dy = -len * Math.cos(dirRad);

        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + dx, y + dy);
        ctx.stroke();

        // Simple flags for speed (every 10 m/s)
        const nFlags = Math.floor(speed / 10);
        for (let i = 0; i < nFlags; i++) {
            const frac = 0.3 + i * 0.1;
            const fx = x + dx * frac;
            const fy = y + dy * frac;
            const side = 5;
            ctx.beginPath();
            ctx.moveTo(fx, fy);
            ctx.lineTo(fx + side * Math.cos(dirRad), fy - side * Math.sin(dirRad));
            ctx.stroke();
        }
    }

});
