// ==========================================================================
// Eses Image Effect Levels
// ==========================================================================
//
// Description:
// The 'Eses Image Effect Levels' node provides a versatile, image editor style
// levels adjustment tool directly within the ComfyUI interface. It allows for
// precise, interactive control over the tonal range of images and masks,
// complete with a live histogram for visual feedback.
//
// Key Features:
//
// - Interactive Controls:
//   - An interactive preview of the level adjustments in the node.
//   - Features sliders for input Black, Mid, and White points, as well as
//     sliders for the final Output Black and White points.
//   - A live histogram visualizes the tonal distribution of the selected 
//     channel.
//
// - Multi-Channel Adjustments:
//   - Apply level adjustments to the combined RGB channels for general 
//     corrections.
//   - Isolate adjustments to the individual Red, Green, or Blue channels.
//   - Apply a separate level adjustment directly to an input mask.
//
// - State Serialization:
//   - All level adjustments are saved with the workflow and restored on 
//     reload.
//   - The node's state persists after refreshing the browser page.
//
// - Live Preview:
//   - The node displays a preview of the connected image with the level
//     adjustments applied in real-time as you move the sliders.
//
// - Quality of Life Features:
//   - "Set Auto Levels" button to automatically calculate optimal
//      input levels.
//   - A simple file-based preset system for saving and loading adjustment
//     presets
//   - "Reset" buttons to revert the current channel or all channels to 
//     default values.
//
// Version: 1.1.0
//
// License: See LICENSE.txt
//
// ==========================================================================


import { app } from "/scripts/app.js";
import { api } from "/scripts/api.js";

const HEADER_HEIGHT = 345;
const PADDING = 10;
const HISTOGRAM_AREA_HEIGHT = 40;
const AREA_SPACING = 8;
const SLIDER_BOX_HEIGHT = 15;


// --- PRESET HANDLING START ---

// Global cache for presets to avoid 
// fetching them for every single node
let allPresets = null;

async function getPresets() {
    if (allPresets === null) {
        try {
            const response = await api.fetchApi("/eses_levels/get_presets", { cache: "no-store" });
            allPresets = await response.json();
            console.log("[EsesImageEffectLevels] Presets loaded:", allPresets);
        } 
        catch (e) {
            console.error("[EsesImageEffectLevels] Failed to load presets:", e);
            allPresets = {};
        }
    }
    
    return allPresets;
}

// Pre-fetch presets when the script is loaded
getPresets();

// --- PRESET HANDLING END ---



app.registerExtension({
    name: "Eses.EsesImageEffectLevels",

    // --- PRESET HANDLING START ---
    async beforeRegisterNodeDef(nodeType, nodeData, app) {
        // Runs once when the node definition is being registered.
        // Dynamically add the preset names to the combo box definition.
        if (nodeData.name === "EsesImageEffectLevels") {
            const presets = await getPresets();
            const presetNames = ["None", ...Object.keys(presets)];

            // Find the 'preset' input in the node's definition and update its options
            const presetInput = nodeData.input.required.preset;
            if (presetInput) {
                presetInput[0] = presetNames;
            }
        }
    },
    // --- PRESET HANDLING END ---


    nodeCreated(node) {

        if (node.comfyClass === "EsesImageEffectLevels") {
            const originalConfigure = node.configure;
            const originalSerialize = node.serialize;
            node.size = [256, 495];
            node.imagePreview = null;
            node.originalImage = null;
            node.originalMask = null;
            node.isManuallyResized = false;
            node.dragging = null;
            node.resetButtonState = 'idle';

            // NEW
            node.onResize = function() { this.isManuallyResized = true; };

            const defaultLevels = () => ({ black_point: 0.0, white_point: 1.0, mid_point: 1.0 });
            const resetAllLevels = () => ({ rgb: defaultLevels(), r: defaultLevels(), g: defaultLevels(), b: defaultLevels(), mask: defaultLevels() });

            node.allLevels = resetAllLevels();
            node.histograms = {};

            let blackWidget, midWidget, whiteWidget;

            function updateWidgetsFromState() {
                const levels = node.allLevels[node.activeChannel];

                if (!levels)
                    return;

                if (blackWidget)
                    blackWidget.value = parseFloat(levels.black_point.toFixed(2));

                if (midWidget)
                    midWidget.value = parseFloat(levels.mid_point.toFixed(2));

                if (whiteWidget)
                    whiteWidget.value = parseFloat(levels.white_point.toFixed(2));
            }

            node.getResetButtonName = (isConfirm = false) => {
                const channelWidget = node.widgets.find(w => w.name === "channel");

                if (node.activeChannel === 'rgb')
                    return isConfirm ? "CONFIRM RESET ALL" : "Reset All Levels";

                const channelName = channelWidget.value;

                return isConfirm ? `CONFIRM RESET ${channelName}` : `Reset ${channelName} Level`;
            };

            node.resetButtonCallback = function () {
                const resetButton = node.widgets.find(w => w.name.startsWith("Reset") || w.name.startsWith("CONFIRM"));

                if (node.resetButtonState === 'armed') {

                    clearTimeout(node.resetTimeout);

                    if (node.activeChannel === 'rgb') {
                        node.allLevels = resetAllLevels();
                        const outputBlackWidget = node.widgets.find(w => w.name === "output_black");
                        const outputWhiteWidget = node.widgets.find(w => w.name === "output_white");

                        if (outputBlackWidget) outputBlackWidget.value = 0;
                        if (outputWhiteWidget) outputWhiteWidget.value = 255;
                    }
                    else {
                        node.allLevels[node.activeChannel] = defaultLevels();
                    }

                    updateWidgetsFromState();
                    node.sendLevelUpdateToPython();
                    resetButton.name = node.getResetButtonName();
                    node.resetButtonState = 'idle';
                }
                else {
                    node.resetButtonState = 'armed';
                    resetButton.name = node.getResetButtonName(true);

                    node.resetTimeout = setTimeout(() => {
                        resetButton.name = node.getResetButtonName();
                        node.resetButtonState = 'idle';
                        app.graph.setDirtyCanvas(true);
                    }, 3000);
                }
                app.graph.setDirtyCanvas(true);
            };

            function setupCustomWidgets() {
                const levelsWidget = node.widgets.find(w => w.name === "all_levels_json");
                const channelWidget = node.widgets.find(w => w.name === "channel");

                if (!levelsWidget || !channelWidget) return;

                levelsWidget.type = "hidden";
                const channelMap = { "RGB": "rgb", "Red": "r", "Green": "g", "Blue": "b", "Mask": "mask" };
                node.activeChannel = channelMap[channelWidget.value] || "rgb";

                if (!node.widgets.find(w => w.name === "Black")) {

                    blackWidget = node.addWidget("number", "Black", 0.0, (val) => {
                        if (node.allLevels[node.activeChannel]) {
                            node.allLevels[node.activeChannel].black_point = val;
                            node.sendLevelUpdateToPython();
                        }
                    },
                        { min: 0.0, max: 1.0, step: 0.01, precision: 2 });

                    midWidget = node.addWidget("number", "Mid", 1.0, (val) => {
                        if (node.allLevels[node.activeChannel]) {
                            node.allLevels[node.activeChannel].mid_point = val;
                            node.sendLevelUpdateToPython();
                        }
                    }, {
                        min: 0.01, max: 9.99, step: 0.01, precision: 2
                    });

                    whiteWidget = node.addWidget("number", "White", 1.0, (val) => {
                        if (node.allLevels[node.activeChannel]) {
                            node.allLevels[node.activeChannel].white_point = val;
                            node.sendLevelUpdateToPython();
                        }
                    }, {
                        min: 0.0, max: 1.0, step: 0.01, precision: 2
                    });
                }
                else {
                    blackWidget = node.widgets.find(w => w.name === "Black");
                    midWidget = node.widgets.find(w => w.name === "Mid");
                    whiteWidget = node.widgets.find(w => w.name === "White");
                }
                
                

                // --- PRESET HANDLING START ---

                if (!node.widgets.find(w => w.name === "Copy Settings")) {

                    node.addWidget("button", "Copy Settings", null, () => {

                        // Find the output widgets
                        const outputBlackWidget = node.widgets.find(w => w.name === "output_black");
                        const outputWhiteWidget = node.widgets.find(w => w.name === "output_white");

                        // Create a new object containing all settings
                        const settingsToSave = {
                            levels: node.allLevels,
                            output_black: outputBlackWidget.value,
                            output_white: outputWhiteWidget.value,
                        };

                        const settingsString = JSON.stringify(settingsToSave, null, 2);
                        
                        navigator.clipboard.writeText(settingsString).then(() => {
                            alert("Level settings copied to clipboard!");
                        }, (err) => {
                            console.error('Could not copy settings: ', err);
                            prompt("Copy this to a new preset .json file:", settingsString);
                        });
                    });
                }


                const presetWidget = node.widgets.find(w => w.name === "preset");

                if (presetWidget) {
                    presetWidget.callback = async (value) => {
                        
                        if (value === "None") return;

                        const presets = await getPresets();
                        const selectedPreset = presets[value];
                        
                        if (selectedPreset) {
                            const outputBlackWidget = node.widgets.find(w => w.name === "output_black");
                            const outputWhiteWidget = node.widgets.find(w => w.name === "output_white");

                            // Check if this is a new preset format with output levels
                            if (selectedPreset.levels && selectedPreset.output_black !== undefined) {
                                
                                // It's a new preset
                                node.allLevels = JSON.parse(JSON.stringify(selectedPreset.levels));
                                outputBlackWidget.value = selectedPreset.output_black;
                                outputWhiteWidget.value = selectedPreset.output_white;
                            } 
                            else {
                                
                                // It's an old preset, load it and reset output levels to default
                                node.allLevels = JSON.parse(JSON.stringify(selectedPreset));
                                outputBlackWidget.value = 0;
                                outputWhiteWidget.value = 255;
                            }

                            // Ensure all channels exist, even if not in preset
                            const allChannels = ["rgb", "r", "g", "b", "mask"];
                            
                            for (const ch of allChannels) {
                                if (!node.allLevels[ch]) {
                                    node.allLevels[ch] = defaultLevels();
                                }
                            }

                            updateWidgetsFromState();
                            node.sendLevelUpdateToPython();
                            node.setDirtyCanvas(true, true);
                        }
                    };
                }

                // --- PRESET HANDLING END ---



                if (!node.widgets.find(w => w.name === "Set Auto Levels")) {
                    
                    node.addWidget("button", "Set Auto Levels", null, () => {
                        
                        const autoLevelsWidget = node.widgets.find(w => w.name === "auto_levels");
                        
                        if (autoLevelsWidget) {
                            const originalValue = autoLevelsWidget.value;
                            autoLevelsWidget.value = true;
                            app.queuePrompt();
                            setTimeout(() => { autoLevelsWidget.value = originalValue;}, 100);
                        }
                    });
                }

                const oldResetBtn = node.widgets.find(w => w && w.name && (w.name.startsWith("Reset") || w.name.startsWith("CONFIRM")));
                
                if (oldResetBtn) 
                    node.widgets.splice(node.widgets.indexOf(oldResetBtn), 1);
                
                const resetButton = node.addWidget("button", node.getResetButtonName(), null, node.resetButtonCallback.bind(node));

                channelWidget.callback = (value) => {
                    node.activeChannel = channelMap[value] || "rgb";
                    resetButton.name = node.getResetButtonName();
                    updateWidgetsFromState();
                    node.updateHistogram();
                    node.sendLevelUpdateToPython();
                };

                const outputBlackWidget = node.widgets.find(w => w.name === "output_black");
                const outputWhiteWidget = node.widgets.find(w => w.name === "output_white");
                
                if (outputBlackWidget) { 
                    outputBlackWidget.callback = () => node.sendLevelUpdateToPython();
                }
                if (outputWhiteWidget) { 
                    outputWhiteWidget.callback = () => node.sendLevelUpdateToPython();
                }
            }

            node.configure = function (data) {
                originalConfigure.apply(this, arguments);
                
                if (data.custom_all_levels) { 
                    this.allLevels = data.custom_all_levels;
                }

                setupCustomWidgets();
                updateWidgetsFromState();
            };

            node.serialize = function () {
                const data = originalSerialize.call(this);
                data.custom_all_levels = node.allLevels;
            
                return data;
            };

            setupCustomWidgets();

            Object.assign(node, {

                getImageArea: function () {
                    const totalContentHeight = this.size[1] - HEADER_HEIGHT - PADDING * 2;
                    const imageAreaHeight = totalContentHeight - HISTOGRAM_AREA_HEIGHT - AREA_SPACING;
                    
                    if (imageAreaHeight < 10) 
                        return null;
                    
                    return { x: PADDING, y: HEADER_HEIGHT + PADDING, width: this.size[0] - PADDING * 2, height: imageAreaHeight };
                },

                getBarArea: function () {
                    const imageArea = this.getImageArea();
                    
                    if (!imageArea) 
                        return null;

                    const barAreaHeight = HISTOGRAM_AREA_HEIGHT - SLIDER_BOX_HEIGHT - 4;
                    return { x: PADDING, y: imageArea.y + imageArea.height + AREA_SPACING, width: this.size[0] - PADDING * 2, height: barAreaHeight };
                },

                getSliderControlArea: function () {
                    const barArea = this.getBarArea();
                    
                    if (!barArea) 
                        return null;

                    return { x: PADDING, y: barArea.y + barArea.height + 4, width: this.size[0] - PADDING * 2, height: SLIDER_BOX_HEIGHT };
                },

                updateHistogram: async function () {
                    const channelWidget = node.widgets.find(w => w.name === "channel");
                    let base_data_image = (this.activeChannel === 'mask') ? this.originalMask : this.originalImage;
                    
                    if (!base_data_image) 
                        return;

                    this.histograms[this.activeChannel] = null;
                    const canvas = document.createElement('canvas');
                    canvas.width = base_data_image.naturalWidth;
                    canvas.height = base_data_image.naturalHeight;
                    
                    canvas.getContext('2d').drawImage(base_data_image, 0, 0);
                    const base_data_b64 = canvas.toDataURL('image/png').split(',')[1];

                    try {
                        const result = await api.fetchApi("/eses_levels/get_histogram", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ base_data_b64, channel_mode: channelWidget.value }) }).then(r => r.json());
                        if (result.histogram) { 
                            this.histograms[this.activeChannel] = result.histogram;
                            this.setDirtyCanvas(true, true);
                        }
                    } 
                    catch (err) { console.error("Failed to fetch histogram:", err);

                    }
                },

                sendLevelUpdateToPython: async function () {
                    this.setDirtyCanvas(true, true);

                    const levelsWidget = this.widgets.find(w => w.name === "all_levels_json");
                    const outputBlackWidget = node.widgets.find(w => w.name === "output_black");
                    const outputWhiteWidget = node.widgets.find(w => w.name === "output_white");
                    
                    if (!levelsWidget || !outputBlackWidget || !outputWhiteWidget) 
                        return;
                    
                    levelsWidget.value = JSON.stringify(this.allLevels);
                    let base_data_type, base_data_image;
                    
                    if (this.activeChannel === 'mask') {
                        
                        if (!this.originalMask) { 
                            this.imagePreview = null;
                            this.setDirtyCanvas(true, true);
                            return;
                        }

                        base_data_type = 'mask';
                        base_data_image = this.originalMask;
                    } 
                    else {
                        if (!this.originalImage) { 
                            this.imagePreview = null;
                            this.setDirtyCanvas(true, true);
                            return;
                        }
                        
                        base_data_type = 'image';
                        base_data_image = this.originalImage;
                    }

                    const canvas = document.createElement('canvas');
                    canvas.width = base_data_image.naturalWidth;
                    canvas.height = base_data_image.naturalHeight;
                    canvas.getContext('2d').drawImage(base_data_image, 0, 0);
                    const base_data_b64 = canvas.toDataURL('image/png').split(',')[1];

                    const body = {
                        base_data_b64, all_levels_json: levelsWidget.value, base_data_type,
                        output_black: outputBlackWidget.value, output_white: outputWhiteWidget.value
                    };

                    try {
                        const result = await api.fetchApi("/eses_levels/apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(r => r.json());
                        
                        if (result.adjusted_image_data) {
                            const img = new Image();
                            img.src = `data:image/png;base64,${result.adjusted_image_data}`;
                            
                            img.onload = () => { 
                                this.imagePreview = img;
                                this.setDirtyCanvas(true, true);
                            };
                        }
                    } 
                    catch (err) { }
                },

                drawHistogram: function(ctx, area, data, step = 1) {
                    if (!data || data.length === 0) return;
                
                    step = Math.max(1, Math.floor(step));
                
                    ctx.fillStyle = "#999";
                
                    const baseBarWidth = area.width / 256;
                
                    for (let i = 0; i < 256; i += step) {
                        const chunk = data.slice(i, i + step);
                        if (chunk.length === 0) continue;
                
                        const maxVal = Math.max(...chunk);
                
                        const barHeight = maxVal * area.height;
                        const barWidth = baseBarWidth * chunk.length; 
                        const x = area.x + i * baseBarWidth;
                
                        ctx.fillRect(x, area.y + area.height - barHeight, barWidth, barHeight);
                    }
                },


                onDrawForeground: function (ctx) {
                    if (this.flags?.collapsed) return;

                    const imageArea = this.getImageArea();
                    const barArea = this.getBarArea();
                    const sliderControlArea = this.getSliderControlArea();

                    if (!imageArea || !barArea || !sliderControlArea) return;

                    if (this.imagePreview) {
                        ctx.drawImage(this.imagePreview, imageArea.x, imageArea.y, imageArea.width, imageArea.height);
                    }
                    else {
                        // --- FIX: Isolate drawing state with save() and restore() ---
                        ctx.save();
                        ctx.fillStyle = LiteGraph.NODE_TEXT_COLOR || "#CCC";
                        ctx.textAlign = "center";
                        ctx.textBaseline = "middle";
                        ctx.font = "bold 14px Arial";
                        const message = "Connect inputs and run workflow";
                        ctx.fillText(message, imageArea.x + imageArea.width / 2, imageArea.y + imageArea.height / 2);
                        ctx.restore();
                        // --- END FIX ---
                    }

                    ctx.fillStyle = "#282828";
                    ctx.fillRect(barArea.x, barArea.y, barArea.width, barArea.height);
                    ctx.fillStyle = "#202020";
                    ctx.fillRect(sliderControlArea.x, sliderControlArea.y, sliderControlArea.width, sliderControlArea.height);

                    const histogramData = this.histograms[this.activeChannel];
                    if (histogramData) {
                        this.drawHistogram(ctx, barArea, histogramData, 1);
                    }

                    const levels = this.allLevels[this.activeChannel];
                    if (!levels) return;

                    const blackX = sliderControlArea.x + levels.black_point * sliderControlArea.width;
                    const whiteX = sliderControlArea.x + levels.white_point * sliderControlArea.width;
                    const relativeRangeWidth = whiteX - blackX;

                    const midPointToSlider = (gamma) => {
                        if (gamma >= 1.0) return 1.0 - (0.5 + ((gamma - 1.0) / 8.99) * 0.5);
                        else return 1.0 - (((gamma - 0.01) / 0.99) * 0.5);
                    };

                    const midHandleX = blackX + (midPointToSlider(levels.mid_point) * relativeRangeWidth);

                    ctx.save();

                    const sliderTipY = sliderControlArea.y + 2.5;
                    const sliderHandleHeight = sliderControlArea.height - 5;

                    ctx.fillStyle = "black";
                    ctx.strokeStyle = "white";
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(blackX, sliderTipY);
                    ctx.lineTo(blackX - 5, sliderTipY + sliderHandleHeight);
                    ctx.lineTo(blackX + 5, sliderTipY + sliderHandleHeight);
                    ctx.closePath();
                    ctx.fill();
                    ctx.stroke();

                    ctx.fillStyle = "white";
                    ctx.strokeStyle = "black";
                    ctx.beginPath();
                    ctx.moveTo(whiteX, sliderTipY);
                    ctx.lineTo(whiteX - 5, sliderTipY + sliderHandleHeight);
                    ctx.lineTo(whiteX + 5, sliderTipY + sliderHandleHeight);
                    ctx.closePath();
                    ctx.fill();
                    ctx.stroke();

                    ctx.fillStyle = "#888";
                    ctx.strokeStyle = "white";
                    ctx.beginPath();
                    ctx.moveTo(midHandleX, sliderTipY);
                    ctx.lineTo(midHandleX - 5, sliderTipY + sliderHandleHeight);
                    ctx.lineTo(midHandleX + 5, sliderTipY + sliderHandleHeight);
                    ctx.closePath();
                    ctx.fill();
                    ctx.stroke();

                    ctx.restore();
                },

                
                onMouseDown: function (event) {
                    const sliderControlArea = this.getSliderControlArea();

                    if (event.button !== 0 || !sliderControlArea) 
                        return false;
                    
                    const localPos = app.canvas.convertEventToCanvasOffset(event);
                    const mouseX = localPos[0] - this.pos[0], mouseY = localPos[1] - this.pos[1];
                    
                    if (mouseX < sliderControlArea.x || mouseX > sliderControlArea.x + sliderControlArea.width || mouseY < sliderControlArea.y || mouseY > sliderControlArea.y + sliderControlArea.height) 
                        return false;
                    
                    const levels = this.allLevels[this.activeChannel];
                    
                    if (!levels) 
                        return false;
                    
                    const blackX = sliderControlArea.x + levels.black_point * sliderControlArea.width;
                    const whiteX = sliderControlArea.x + levels.white_point * sliderControlArea.width;
                    const relativeRangeWidth = whiteX - blackX;
                    
                    const midPointToSlider = (gamma) => {
                        if (gamma >= 1.0) { 
                            return 1.0 - (0.5 + ((gamma - 1.0) / 8.99) * 0.5);
                        }
                        else { 
                            return 1.0 - (((gamma - 0.01) / 0.99) * 0.5);
                        }
                    };

                    const midHandleX = blackX + (midPointToSlider(levels.mid_point) * relativeRangeWidth);

                    if (Math.abs(mouseX - midHandleX) < 10) { 
                        this.dragging = 'mid';
                    }
                    else if (Math.abs(mouseX - blackX) < 10) { 
                        this.dragging = 'black';
                    }
                    else if (Math.abs(mouseX - whiteX) < 10) { 
                        this.dragging = 'white';
                    }

                    return this.dragging !== null;
                },

                onMouseMove: function (event) {
                    if (event.buttons !== 1) { 
                        if (this.dragging) { 
                            this.dragging = null;
                            this.sendLevelUpdateToPython();
                        } return;
                    }

                    if (!this.dragging) 
                        return;

                    const sliderControlArea = this.getSliderControlArea();

                    if (!sliderControlArea) 
                        return;

                    const localPos = app.canvas.convertEventToCanvasOffset(event);
                    const mouseX = localPos[0] - this.pos[0];
                    const levels = this.allLevels[this.activeChannel];

                    if (!levels) 
                        return;

                    if (this.dragging === 'black' || this.dragging === 'white') {
                        let newLevel = (mouseX - sliderControlArea.x) / sliderControlArea.width;
                        
                        newLevel = Math.max(0.0, Math.min(1.0, newLevel));
                        
                        if (this.dragging === 'black') 
                            levels.black_point = Math.min(newLevel, levels.white_point - 0.01);
                        else 
                            levels.white_point = Math.max(newLevel, levels.black_point + 0.01);
                    } 
                    else if (this.dragging === 'mid') {
                        const blackX = sliderControlArea.x + levels.black_point * sliderControlArea.width;
                        const whiteX = sliderControlArea.x + levels.white_point * sliderControlArea.width;
                        const relativeRangeWidth = whiteX - blackX;

                        if (relativeRangeWidth < 1) 
                            return;

                        let relativePos = (mouseX - blackX) / relativeRangeWidth;
                        relativePos = Math.max(0.0, Math.min(1.0, relativePos));
                        let invertedPos = 1.0 - relativePos;

                        if (invertedPos >= 0.5) { 
                            levels.mid_point = 1.0 + ((invertedPos - 0.5) / 0.5) * (9.99 - 1.0);
                        }
                        else {
                            levels.mid_point = 0.01 + (invertedPos / 0.5) * (1.0 - 0.01);
                        }

                        levels.mid_point = parseFloat(levels.mid_point.toFixed(2));
                    }

                    updateWidgetsFromState();
                    this.setDirtyCanvas(true, true);
                    clearTimeout(this.updateTimeout);
                    this.updateTimeout = setTimeout(() => this.sendLevelUpdateToPython(), 50);
                },

                onMouseUp: function (event) { 

                    if (this.dragging) { 
                        this.dragging = null;
                        this.sendLevelUpdateToPython();
                    } 
                }
            });

            const methodsToBind = ['getImageArea', 'getBarArea', 'getSliderControlArea', 'updateHistogram', 'sendLevelUpdateToPython', 'onDrawForeground', 'onMouseDown', 'onMouseMove', 'onMouseUp', 'drawHistogram'];
            
            methodsToBind.forEach(m => { 
                
                if (node[m])
                    node[m] = node[m].bind(node);
            });
        }
    },
});



// Event listeners -----------

api.addEventListener("eses.levels_preview_base", ({ detail }) => {
    const node = app.graph.getNodeById(detail.node_id);
    
    if (node) {
        node.isManuallyResized = false;

        if (detail.updated_levels) {
            
            Object.assign(node.allLevels, detail.updated_levels);
            const channelWidget = node.widgets.find(w => w.name === "channel");
            const channelMap = { "RGB": "rgb", "Red": "r", "Green": "g", "Blue": "b", "Mask": "mask" };
            const activeChannel = channelMap[channelWidget.value] || "rgb";
            
            if (node.activeChannel === "rgb") {
                const blackWidget = node.widgets.find(w => w.name === "Black");
                const midWidget = node.widgets.find(w => w.name === "Mid");
                const whiteWidget = node.widgets.find(w => w.name === "White");
                const levels = node.allLevels.rgb;
                
                if (levels) {
                    if (blackWidget) 
                        blackWidget.value = parseFloat(levels.black_point.toFixed(2));
                    if (midWidget) 
                        midWidget.value = parseFloat(levels.mid_point.toFixed(2));
                    if (whiteWidget) 
                        whiteWidget.value = parseFloat(levels.white_point.toFixed(2));
                }
            }
        }

        const onAssetLoad = async () => {
            
            if (!node.isManuallyResized) {
                const sizingObj = node.originalImage || node.originalMask;
                
                if (sizingObj) {
                    const aspectRatio = sizingObj.naturalWidth / sizingObj.naturalHeight;
                    const imageDrawWidth = node.size[0] - PADDING * 2;
                    const imageDrawHeight = imageDrawWidth / aspectRatio;
                    node.size[1] = imageDrawHeight + HISTOGRAM_AREA_HEIGHT + AREA_SPACING + HEADER_HEIGHT + PADDING * 2;
                    node.isManuallyResized = true;
                }
            }

            await node.updateHistogram();
            await node.sendLevelUpdateToPython();
        };

        let assetsToLoad = 0;

        if (detail.image_data)
            assetsToLoad++;

        if (detail.mask_data)
            assetsToLoad++;

        if (assetsToLoad === 0) {
            onAssetLoad();
            return;
        }

        let loadedCount = 0;

        const assetLoadedCallback = async () => {
            if (++loadedCount === assetsToLoad) {
                await onAssetLoad();
            }
        };

        if (detail.image_data) {
            const img = new Image();
            img.src = "data:image/png;base64," + detail.image_data;
            img.onload = assetLoadedCallback;
            node.originalImage = img;
        } 
        else {
            node.originalImage = null;
        }

        if (detail.mask_data) {
            const mask = new Image();
            mask.src = "data:image/png;base64," + detail.mask_data;
            mask.onload = assetLoadedCallback;
            node.originalMask = mask;
        } 
        else {
            node.originalMask = null;
        }
    }
});