'use strict';
'require view';
'require uci';
'require rpc';
'require dom';
'require ui';

/* OpenWrt 25.12 / LuCI JavaScript view, no Lua or luci-compat required. */

var callGetDevices = rpc.declare({
	object: 'luci.timecontrol',
	method: 'get_devices',
	expect: { devices: [] },
	reject: true
});

var callReload = rpc.declare({
	object: 'luci.timecontrol',
	method: 'reload'
});

var callUciCommit = rpc.declare({
	object: 'uci',
	method: 'commit',
	params: [ 'config' ],
	reject: true
});

var callGetTempAllow = rpc.declare({
	object: 'luci.timecontrol',
	method: 'get_temp_allow',
	expect: { temps: [] },
	reject: true
});

var callSetTempAllow = rpc.declare({
	object: 'luci.timecontrol',
	method: 'set_temp_allow',
	params: [ 'mac', 'hours', 'name' ],
	reject: true
});

var callClearTempAllow = rpc.declare({
	object: 'luci.timecontrol',
	method: 'clear_temp_allow',
	params: [ 'mac' ],
	reject: true
});

var WEEKDAYS = [
	[ 'Mon', '周一' ], [ 'Tue', '周二' ], [ 'Wed', '周三' ],
	[ 'Thu', '周四' ], [ 'Fri', '周五' ], [ 'Sat', '周六' ],
	[ 'Sun', '周日' ]
];

var VENDORS = {
	'7811DC': 'Sony', '103D0A': 'TCL/Roku', 'F49D8A': 'Anker',
	'001018': 'Broadcom', '0019D2': 'Huawei', '00E04C': 'Realtek',
	'0050F2': 'Microsoft', '001B21': 'Intel', '00C0CA': 'Intel',
	'001DD8': 'Microsoft', '984FEE': 'Apple', 'F0B479': 'Apple',
	'ACBC32': 'Apple', '94BF2D': 'Apple', '3CE072': 'Apple',
	'685B35': 'Apple', 'A8BE27': 'Apple', '50ED3C': 'Apple',
	'DC2C26': 'Apple', '88E9FE': 'Apple', '849866': 'Samsung',
	'A0CC2B': 'Samsung', '3065EC': 'Samsung', '54880E': 'Samsung',
	'B47C9C': 'Amazon', '747548': 'Amazon', '0C47C9': 'Amazon',
	'F0272D': 'Amazon', '74C63B': 'Amazon', '84D6D0': 'Amazon',
	'44650D': 'Amazon', '08ED02': 'Amazon', 'AC63BE': 'Amazon',
	'50F5DA': 'Amazon', '00FC8B': 'Amazon', '88C9D0': 'Xiaomi',
	'286C07': 'Xiaomi', 'F0B429': 'Xiaomi', '9C99A0': 'Xiaomi',
	'185936': 'Xiaomi', '98FAE3': 'Xiaomi', '640980': 'Xiaomi',
	'8C882B': 'Xiaomi', '00EC0A': 'Xiaomi', '70BB3E': 'Xiaomi',
	'50EC50': 'Xiaomi', '8CEBE6': 'Xiaomi', '9CEFD5': 'Oppo',
	'1C687E': 'Oppo', '8C6D50': 'Oppo', 'E8BBA8': 'Oppo',
	'ACCB51': 'Oppo/OnePlus', '886AB1': 'vivo', 'C46516': 'vivo',
	'00A0C9': 'Intel', 'D4E8B2': 'Tuya', 'D4A651': 'Tuya',
	'7CF666': 'Tuya', '508A06': 'Tuya', 'D8F15B': 'Tuya',
	'68572D': 'Tuya', '1869D8': 'Tuya', '246F28': 'ESP32',
	'2462AB': 'ESP8266', '2CF432': 'ESP8266', '5CCF7F': 'ESP8266',
	'18FE34': 'ESP8266', '60019F': 'ESP8266', 'A020A6': 'ESP8266',
	'AC2B6E': 'Intel NUC', '4CCC6A': 'Intel NUC', 'F8633F': 'Intel NUC'
};

function vendorOf(mac) {
	if (!mac)
		return '';

	return VENDORS[String(mac).replace(/:/g, '').toUpperCase().substring(0, 6)] || '';
}

function commitChanges() {
	// uci.apply() enables rollback + deferred confirm; reloading the page
	// immediately would cancel confirm and roll everything back. Use a plain
	// uci commit instead, then reload the timecontrol service explicitly.
	return uci.save()
		.then(function() { return callUciCommit('timecontrol'); })
		.then(function() { return callReload(); });
}

function reportError(err) {
	var msg = (err && err.message) ? err.message : String(err || '未知错误');
	alert('操作失败: ' + msg);
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('timecontrol'),
			callGetDevices(),
			callGetTempAllow()
		]);
	},

	render: function(data) {
		// expect: { devices: [] } makes rpc.declare return the array itself
		var devices = Array.isArray(data[1]) ? data[1] : [];
		var devicesByName = {};
		var slots = uci.sections('timecontrol', 'timeslot');

		var uciDeviceByMac = {};

		uci.sections('timecontrol', 'device').forEach(function(section) {
			devicesByName[section['.name']] = section;
			var sectionMac = String(section.mac || '').toLowerCase();
			if (sectionMac)
				uciDeviceByMac[sectionMac] = section;
		});

		var tempList = Array.isArray(data[2]) ? data[2] : [];
		var tempByMac = {};
		var deviceByMac = {};
		var countdownNodes = [];
		devices.forEach(function(device) {
			deviceByMac[String(device.mac || '').toLowerCase()] = device;
		});
		tempList.forEach(function(item) {
			tempByMac[String(item.mac || '').toLowerCase()] = item;
		});

		function formatDuration(seconds) {
			var sec = Math.max(0, Math.floor(seconds));
			var hours = Math.floor(sec / 3600);
			var minutes = Math.floor((sec % 3600) / 60);
			return hours > 0 ? hours + '小时' + minutes + '分' : minutes + '分';
		}

		function formatClock(endMs) {
			var d = new Date(endMs);
			return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
		}

		function tempEndMs(item) {
			if (item && item.ends_at)
				return Number(item.ends_at) * 1000;
			return Date.now() + Number((item && item.expires) || 0) * 1000;
		}

		var statusNodes = [];
		var DAY_NAMES = [ 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat' ];

		function parseMinutes(value) {
			var parts = String(value || '').split(':');
			if (parts.length < 2)
				return -1;
			var h = parseInt(parts[0], 10);
			var m = parseInt(parts[1], 10);
			return isNaN(h) || isNaN(m) ? -1 : h * 60 + m;
		}

		function deviceBlocked(deviceId, mac) {
			var cfg = devicesByName[deviceId];
			if (!cfg || String(cfg.enable || '1') === '0')
				return false;

			var macKey = String(mac || cfg.mac || '').toLowerCase();
			if (tempByMac[macKey])
				return false;

			var now = new Date();
			var day = DAY_NAMES[now.getDay()];
			var minute = now.getHours() * 60 + now.getMinutes();

			for (var i = 0; i < slots.length; i++) {
				var slot = slots[i];
				if (slot.device !== deviceId || String(slot.enable || '1') === '0')
					continue;
				if (String(slot.weekdays || '').split(/\s+/).indexOf(day) === -1)
					continue;

				var start = parseMinutes(slot.start_time);
				var stop = parseMinutes(slot.stop_time);
				if (start < 0 || stop < 0)
					continue;

				if (start <= stop) {
					if (minute >= start && minute < stop)
						return true;
				}
				else if (minute >= start || minute < stop) {
					return true;
				}
			}

			return false;
		}

		function statusTitle(blocked, mac) {
			if (tempByMac[String(mac || '').toLowerCase()])
				return '可上网（临时放行中）';
			return blocked ? '不可上网（命中黑名单时段）' : '可上网';
		}

		function countdownText(endMs) {
			return '临时放行中 · 剩余 ' + formatDuration((endMs - Date.now()) / 1000) +
				'（至 ' + formatClock(endMs) + '）';
		}

		function updateCountdowns() {
			for (var i = 0; i < countdownNodes.length; i++) {
				var node = countdownNodes[i];
				var end = parseInt(node.getAttribute('data-end'), 10);
				node.textContent = countdownText(end);
			}

			for (var j = 0; j < statusNodes.length; j++) {
				var entry = statusNodes[j];
				var blocked = deviceBlocked(entry.deviceId, entry.mac);
				entry.node.textContent = blocked ? '❌' : '✅';
				entry.node.title = statusTitle(blocked, entry.mac);
			}
		}
		setInterval(updateCountdowns, 30000);

		var style = E('style', {}, [
			'.timecontrol-table { width: 100%; border-collapse: collapse; margin: 20px 0; }',
			'.timecontrol-table th, .timecontrol-table td { padding: 10px; text-align: left; border: 1px solid #ddd; }',
			'.timecontrol-table th { background: #f0f0f0; }',
			'.timecontrol-form { background: #f9f9f9; padding: 15px; margin: 10px 0; border: 1px solid #ddd; }',
			'.timecontrol-row { margin: 10px 0; }',
			'.timecontrol-row label { display: inline-block; width: 100px; }',
			'.timecontrol-btn { padding: 5px 12px; margin: 2px; border: 1px solid #007bff; border-radius: 4px; background: #007bff; color: #fff; cursor: pointer; }',
			'.timecontrol-btn:hover { background: #0056b3; }',
			'.timecontrol-add { background: #4CAF50; border-color: #4CAF50; padding: 8px 16px; }',
			'.timecontrol-delete { background: #f44336; border-color: #f44336; padding: 5px 10px; }',
			'.timecontrol-edit { background: #2196F3; border-color: #2196F3; padding: 5px 10px; }',
			'.timecontrol-disable { background: #ff9800; border-color: #ff9800; padding: 5px 10px; }',
			'.timecontrol-enable { background: #4CAF50; border-color: #4CAF50; padding: 5px 10px; }',
			'.weekday-container { display: flex; flex-wrap: wrap; gap: 8px; margin: 15px 0; justify-content: center; }',
			'.weekday-container label { display: flex; align-items: center; background: #f8f9fa; padding: 8px 12px; border: 1px solid #dee2e6; border-radius: 4px; cursor: pointer; min-width: 60px; justify-content: center; }',
			'.weekday-container input { margin-right: 6px; }',
			'@media (max-width: 768px) {',
			'  .weekday-container { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; padding: 0 5px; }',
			'  .weekday-container label { padding: 12px 16px; border-width: 2px; font-size: 16px; min-height: 48px; }',
			'  .weekday-container input { transform: scale(1.2); }',
			'}'
		].join('\n'));

		var select = E('select', { id: 'new_device', style: 'width: 300px' }, [
			E('option', { value: '' }, '-- 请选择设备 --')
		]);

		devices.slice().sort(function(a, b) {
			return String(a.name || '').localeCompare(String(b.name || ''));
		}).forEach(function(device) {
			var vendor = vendorOf(device.mac);
			var display = device.name || vendor || '未知设备';

			if (vendor && display.indexOf(vendor) === -1)
				display = display + ' [' + vendor + ']';

			select.appendChild(E('option', {
				value: display + ' (' + device.mac + ')'
			}, display + ' - ' + (device.ip || '') + ' (' + device.mac + ')'));
		});

		var weekdayBoxes = {};
		var weekdayRow = E('div', { 'class': 'weekday-container' });

		WEEKDAYS.forEach(function(day) {
			var checkbox = E('input', { type: 'checkbox', id: 'weekday_' + day[0] });
			weekdayBoxes[day[0]] = checkbox;
			weekdayRow.appendChild(E('label', {}, [ checkbox, E('span', {}, day[1]) ]));
		});

		function selectDays(days) {
			WEEKDAYS.forEach(function(day) {
				weekdayBoxes[day[0]].checked = days.indexOf(day[0]) !== -1;
			});
		}

		var shortcutRow = E('div', {}, [
			E('button', { type: 'button', 'class': 'timecontrol-btn' }, '全选'),
			E('button', { type: 'button', 'class': 'timecontrol-btn' }, '全不选'),
			E('button', { type: 'button', 'class': 'timecontrol-btn' }, '工作日'),
			E('button', { type: 'button', 'class': 'timecontrol-btn' }, '周末')
		]);

		shortcutRow.children[0].addEventListener('click', function() {
			selectDays(WEEKDAYS.map(function(d) { return d[0]; }));
		});
		shortcutRow.children[1].addEventListener('click', function() { selectDays([]); });
		shortcutRow.children[2].addEventListener('click', function() {
			selectDays([ 'Mon', 'Tue', 'Wed', 'Thu', 'Fri' ]);
		});
		shortcutRow.children[3].addEventListener('click', function() { selectDays([ 'Sat', 'Sun' ]); });

		var manualNameInput = E('input', { type: 'text', id: 'manual_name', placeholder: '例如：客厅电视' });
		var manualMacInput = E('input', { type: 'text', id: 'manual_mac', placeholder: 'XX:XX:XX:XX:XX:XX' });
		var startTime = E('input', { type: 'time', id: 'start_time' });
		var stopTime = E('input', { type: 'time', id: 'stop_time' });
		var submitButton = E('button', {
			type: 'button',
			'class': 'timecontrol-btn timecontrol-add'
		}, '提交');

		submitButton.addEventListener('click', function() {
			var manualMac = manualMacInput.value.trim();
			var manualName = manualNameInput.value.trim();
			var name, mac;

			if (manualMac) {
				if (!/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(manualMac)) {
					alert('MAC 地址格式不正确，应为 XX:XX:XX:XX:XX:XX');
					return;
				}
				mac = manualMac.toUpperCase();
				name = manualName || '手动设备';
			}
			else {
				var match = select.value.match(/^(.*) \(([0-9A-Fa-f:]{17})\)$/);
				if (!match) {
					alert('请选择设备，或在下方手动输入设备名称和 MAC 地址');
					return;
				}
				name = match[1];
				mac = match[2];
			}

			var weekdays = WEEKDAYS.filter(function(d) {
				return weekdayBoxes[d[0]].checked;
			}).map(function(d) { return d[0]; });

			if (weekdays.length === 0 || !startTime.value || !stopTime.value) {
				alert('请填写完整信息');
				return;
			}

			var deviceId = 'device_' + mac.toLowerCase().replace(/:/g, '');

			if (!uci.get('timecontrol', deviceId)) {
				uci.add('timecontrol', 'device', deviceId);
				uci.set('timecontrol', deviceId, 'name', name);
				uci.set('timecontrol', deviceId, 'mac', mac);
				uci.set('timecontrol', deviceId, 'enable', '1');
			}

			var ruleId = 'rule_' + deviceId + '_' + Date.now();
			uci.add('timecontrol', 'timeslot', ruleId);
			uci.set('timecontrol', ruleId, 'device', deviceId);
			uci.set('timecontrol', ruleId, 'weekdays', weekdays.join(' '));
			uci.set('timecontrol', ruleId, 'start_time', startTime.value);
			uci.set('timecontrol', ruleId, 'stop_time', stopTime.value);
			uci.set('timecontrol', ruleId, 'enable', '1');

			commitChanges().then(function() {
				location.reload();
			}).catch(reportError);
		});

		var form = E('div', { 'class': 'timecontrol-form' }, [
			E('h4', {}, '添加新的禁止上网规则'),
			E('div', { style: 'font-size:12px;color:#666;margin:-5px 0 10px 0' },
				'列表中的时段将禁止设备上网，其他时间正常放行'),
			E('div', { 'class': 'timecontrol-row' }, [ E('label', {}, '选择设备:'), select ]),
			E('div', { 'class': 'timecontrol-row' }, [
				E('label', {}, '手动输入:'), manualNameInput, manualMacInput
			]),
			E('div', { style: 'font-size:12px;color:#666;margin:-5px 0 10px 100px' },
				'列表为空时可手动填写设备名称和 MAC 地址，填写后优先使用手动输入'),
			E('div', { 'class': 'timecontrol-row' }, [ E('label', {}, '生效日期:'), shortcutRow ]),
			weekdayRow,
			E('div', { 'class': 'timecontrol-row' }, [
				E('label', {}, '开始时间:'), startTime,
				E('label', { style: 'margin-left:20px' }, '结束时间:'), stopTime
			]),
			E('div', { 'class': 'timecontrol-row' }, [ submitButton ])
		]);

		var tbody = E('tbody');

		function buildTempCell(mac) {
			var key = String(mac || '').toLowerCase();
			var current = tempByMac[key];
			var discovered = deviceByMac[key];
			var configured = uciDeviceByMac[key];
			var deviceName = (discovered && discovered.name) ||
				(configured && configured.name) || mac;
			var hoursInput;
			var button;

			if (!current) {
				hoursInput = E('input', {
					type: 'number', min: '0.1', step: '0.5', value: '1',
					title: '临时放行小时数', style: 'width:70px'
				});
				button = E('button', {
					type: 'button',
					'class': 'timecontrol-btn timecontrol-edit'
				}, '临时放行');

				button.addEventListener('click', function() {
					var hours = parseFloat(hoursInput.value);
					if (!(hours > 0)) {
						alert('请输入大于 0 的小时数');
						return;
					}
					callSetTempAllow(mac, hours, deviceName).then(function() {
						location.reload();
					}).catch(reportError);
				});

				return E('td', {}, [ hoursInput, button ]);
			}

			var endMs = tempEndMs(current);
			var countdown = E('span', {
				'class': 'temp-countdown',
				'data-end': String(endMs),
				style: 'display:inline-block;background:#d4edda;color:#155724;padding:3px 8px;border-radius:4px;font-weight:bold;margin-right:6px'
			}, countdownText(endMs));
			countdownNodes.push(countdown);

			hoursInput = E('input', {
				type: 'number', min: '0.1', step: '0.5',
				value: String(Math.max(0.5, Math.ceil((current.expires || 0) / 3600))),
				title: '新的临时放行小时数', style: 'width:70px'
			});
			button = E('button', {
				type: 'button',
				'class': 'timecontrol-btn timecontrol-edit'
			}, '修改');

			button.addEventListener('click', function() {
				var hours = parseFloat(hoursInput.value);
				if (!(hours > 0)) {
					alert('请输入大于 0 的小时数');
					return;
				}
				callSetTempAllow(mac, hours).then(function() {
					location.reload();
				}).catch(reportError);
			});

			var clearButton = E('button', {
				type: 'button',
				'class': 'timecontrol-btn timecontrol-delete'
			}, '取消');

			clearButton.addEventListener('click', function() {
				callClearTempAllow(mac).then(function() {
					location.reload();
				}).catch(reportError);
			});

			return E('td', {}, [ countdown, hoursInput, button, clearButton ]);
		}

		function buildEditRow(slot, device) {
			var weekdayChecks = {};
			var currentDays = String(slot.weekdays || '').split(/\s+/);
			var weekdaysBox = E('div', {
				'class': 'weekday-container',
				style: 'gap:4px;margin:0;justify-content:flex-start'
			});

			WEEKDAYS.forEach(function(day) {
				var checkbox = E('input', { type: 'checkbox' });
				checkbox.checked = currentDays.indexOf(day[0]) !== -1;
				weekdayChecks[day[0]] = checkbox;
				weekdaysBox.appendChild(E('label', {
					style: 'padding:4px 6px;min-width:auto;font-size:12px'
				}, [ checkbox, E('span', {}, day[1]) ]));
			});

			var startInput = E('input', { type: 'time', value: slot.start_time || '' });
			var stopInput = E('input', { type: 'time', value: slot.stop_time || '' });
			var enableSelect = E('select', {}, [
				E('option', { value: '1' }, '启用'),
				E('option', { value: '0' }, '禁用')
			]);
			enableSelect.value = String(slot.enable || '1') === '0' ? '0' : '1';

			var saveButton = E('button', {
				type: 'button',
				'class': 'timecontrol-btn timecontrol-add'
			}, '保存');
			var cancelButton = E('button', {
				type: 'button',
				'class': 'timecontrol-btn'
			}, '取消');

			saveButton.addEventListener('click', function() {
				var days = WEEKDAYS.filter(function(day) {
					return weekdayChecks[day[0]].checked;
				}).map(function(day) { return day[0]; }).join(' ');
				if (!days || !startInput.value || !stopInput.value) {
					alert('请填写星期、开始时间和结束时间');
					return;
				}

				uci.set('timecontrol', slot['.name'], 'weekdays', days);
				uci.set('timecontrol', slot['.name'], 'start_time', startInput.value);
				uci.set('timecontrol', slot['.name'], 'stop_time', stopInput.value);
				uci.set('timecontrol', slot['.name'], 'enable', enableSelect.value);

				commitChanges().then(function() {
					location.reload();
				}).catch(reportError);
			});

			cancelButton.addEventListener('click', function() {
				location.reload();
			});

			return E('tr', {}, [
				E('td', {}, String(device.name || '未知设备')),
				E('td', {}, String(device.mac || '')),
				E('td', {}, weekdaysBox),
				E('td', {}, [ startInput, ' - ', stopInput ]),
				E('td', {}, enableSelect),
				E('td', {}, '—'),
				E('td', {}, [ saveButton, cancelButton ])
			]);
		}

		slots.forEach(function(slot) {
			var device = devicesByName[slot.device];

			if (!device)
				return;

			var weekdays = String(slot.weekdays || '').split(/\s+/).filter(Boolean).map(function(day) {
				var found = WEEKDAYS.filter(function(d) { return d[0] === day; })[0];
				return found ? found[1] : day;
			}).join(' ');

			// 旧配置没有 enable 选项时视为启用
			var ruleEnabled = String(slot.enable || '1') !== '0';

			var toggleButton = E('button', {
				type: 'button',
				'class': 'timecontrol-btn ' + (ruleEnabled ? 'timecontrol-disable' : 'timecontrol-enable')
			}, ruleEnabled ? '禁用' : '启用');

			toggleButton.addEventListener('click', function() {
				uci.set('timecontrol', slot['.name'], 'enable', ruleEnabled ? '0' : '1');
				commitChanges().then(function() {
					location.reload();
				}).catch(reportError);
			});

			var editButton = E('button', {
				type: 'button',
				'class': 'timecontrol-btn timecontrol-edit'
			}, '编辑');

			editButton.addEventListener('click', function() {
				var row = editButton.parentNode.parentNode;
				row.parentNode.replaceChild(buildEditRow(slot, device), row);
			});

			var deleteButton = E('button', {
				type: 'button',
				'class': 'timecontrol-btn timecontrol-delete'
			}, '删除');

			deleteButton.addEventListener('click', function() {
				if (!confirm('确定要删除该控制规则吗？'))
					return;

				var ruleId = slot['.name'];
				var owner = slot.device;
				var otherRules = slots.filter(function(s) {
					return s.device === owner && s['.name'] !== ruleId;
				});

				uci.remove('timecontrol', ruleId);

				if (owner && otherRules.length === 0 && devicesByName[owner])
					uci.remove('timecontrol', owner);

				commitChanges().then(function() {
					location.reload();
				}).catch(reportError);
			});

			var blocked = deviceBlocked(slot.device, device.mac);
			var statusCell = E('td', {
				title: statusTitle(blocked, device.mac),
				style: 'font-size:16px'
			}, blocked ? '❌' : '✅');
			statusNodes.push({ node: statusCell, deviceId: slot.device, mac: device.mac });

			tbody.appendChild(E('tr', {}, [
				E('td', {}, String(device.name || '未知设备')),
				E('td', {}, String(device.mac || '')),
				E('td', {}, weekdays),
				E('td', {}, (slot.start_time || '') + ' - ' + (slot.stop_time || '')),
				statusCell,
				buildTempCell(device.mac),
				E('td', {}, [ editButton, toggleButton, deleteButton ])
			]));
		});

		var tempBanner = E('div', {
			style: tempList.length
				? 'background:#d4edda;border:1px solid #c3e6cb;color:#155724;padding:10px 12px;border-radius:4px;margin:10px 0;font-size:13px;font-weight:bold'
				: 'display:none'
		});

		if (tempList.length) {
			var labels = tempList.map(function(item) {
				var macKey = String(item.mac || '').toLowerCase();
				var endMs = tempEndMs(item);
				var discovered = deviceByMac[macKey];
				var configured = uciDeviceByMac[macKey];
				var label = item.name ||
					(discovered && discovered.name) ||
					(configured && configured.name) || item.mac;
				return label + '（至 ' + formatClock(endMs) + '）';
			});
			tempBanner.textContent = '当前有 ' + tempList.length + ' 个临时放行生效：' + labels.join('、');
		}

		return E('div', {}, [
			style,
			E('h3', {}, '禁止上网列表（黑名单）'),
			E('div', {
				style: 'background:#fff3cd;border:1px solid #ffeeba;color:#856404;padding:10px 12px;border-radius:4px;margin:10px 0;font-size:13px'
			}, '当前为黑名单模式：下表中列出的设备与时间段将禁止上网，未列出的时间正常放行。'),
			tempBanner,
			form,
			E('table', { 'class': 'timecontrol-table', id: 'rules-table' }, [
				E('thead', {}, E('tr', {}, [
					E('th', {}, '设备'),
					E('th', {}, 'MAC地址'),
					E('th', {}, '生效日期'),
					E('th', {}, '禁止时间'),
					E('th', {}, '上网状态'),
					E('th', {}, '临时放行(小时)'),
					E('th', {}, '操作')
				])),
				tbody
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
