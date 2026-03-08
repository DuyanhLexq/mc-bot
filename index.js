const express = require("express");
const app = express();

const PORT = process.env.PORT || 3000;

app.get("/", (req, res) => {
  res.send("Bot is running");
});

app.listen(PORT, () => {
  console.log("Web server running on port", PORT);
});

const mineflayer = require("mineflayer");
const { askGemini, validateCommand, decideCommand } = require("./ai");
const fs = require("fs");

const { pathfinder, Movements, goals } = require("mineflayer-pathfinder");
const { GoalNear } = goals;

const config = JSON.parse(fs.readFileSync("./config.json"));

function createBot() {
  const bot = mineflayer.createBot({
    host: config.host,
    port: config.port,
    username: config.username,
    version: config.version,
    keepAlive:true,
    connectTimeout:60000
  });

  bot.loadPlugin(pathfinder);

  let afkInterval = null;
  let homePos = null;
  let wanderInterval = null;
  let followTarget = null;
  let defaultMove;
  let aiCooldown = false;

  bot.on("login", () => {
    console.log("Bot đã vào server");
  });

  bot.on("spawn", () => {
    console.log("Bot spawn");

    defaultMove = new Movements(bot);

    defaultMove.allow1by1towers = true;
    defaultMove.allowParkour = true;
    defaultMove.canDig = false;

    bot.pathfinder.setMovements(defaultMove);

    homePos = bot.entity.position.clone();

    startWander();

    setTimeout(() => {
      bot.chat(
        `/tellraw @a {"text":"hello ae tôi là ","extra":[{"text":"${config.username}","color":"yellow"},{"text":" !"}]}`,
      );
    }, 3000);

    if (!afkInterval) {
      afkInterval = setInterval(() => {
        bot.setControlState("jump", true);

        setTimeout(() => {
          bot.setControlState("jump", false);
        }, 500);

        const yaw = Math.random() * Math.PI * 2;
        const pitch = (Math.random() - 0.5) * 0.5;

        bot.look(yaw, pitch, true);
      }, 60000);
    }
  });

  // PLAYER JOIN

  bot.on("playerJoined", (player) => {
    if (!player.username || player.username === bot.username) return;

    bot.chat(
      `/tellraw @a [{"text":"chào bạn "},{"text":"${player.username}","color":"yellow"},{"text":" ${config.username} chờ hơi lâu rồi "},{"text":"o(≧▽≦)o","color":"light_purple"}]`,
    );

    bot.chat(`/tp ${player.username}`);
  });

  // DEATH + ADVANCEMENT

  bot.on("messagestr", (msg) => {
    const deathRegex =
      /^(\w+).*(died|slain|burned|fell|blown|shot|killed|hit the ground|tried to swim)/i;

    const deathMatch = msg.match(deathRegex);

    if (deathMatch) {
      const player = deathMatch[1];

      bot.chat(
        `/tellraw @a [{"text":"${player}","color":"yellow"},{"text":" - đã yên nghỉ nơi chín suối "},{"text":"（￣︶￣）↗","color":"light_purple"}]`,
      );

      return;
    }

    const advRegex =
      /^(\w+)\s(has made the advancement|has completed the challenge|has reached the goal)/i;

    const advMatch = msg.match(advRegex);

    if (advMatch) {
      const player = advMatch[1];

      bot.chat(
        `/tellraw @a [{"text":"${player}","color":"yellow"},{"text":" giỏi quá đi "},{"text":":o.","color":"light_purple"}]`,
      );

      return;
    }
  });

  // AI CHAT

  // ---------------- AI CHAT (REPLACE THIS BLOCK) ----------------
  bot.on("messagestr", async (msg) => {
    if (msg === "pybot,day") {
      bot.chat("/time set day");
      bot.chat("đã chuyển sang ngày (￣▽￣)");
      return;
    }
    if (msg === "pybot,night") {
      bot.chat("/time set night");
      bot.chat("đã chuyển sang đêm ＞﹏＜");
      return;
    }
    const match = msg.match(/^<([^>]+)>\s(.+)/);
    if (!match) return;

    const username = match[1];
    const message = match[2];

    if (username === bot.username) return;
    if (!message.toLowerCase().includes(config.username.toLowerCase())) return;
    if (aiCooldown) return;

    aiCooldown = true;
    setTimeout(() => {
      aiCooldown = false;
    }, 5000);

    try {
      const raw = await askGemini(message, username);
      console.log("Gemini raw response:", raw);

      if (!raw) return;

      // NORMALIZE raw -> payload { text?, command? }
      let payload = null;

      // case A: raw is a string (SDK might return string)
      if (typeof raw === "string") {
        let s = raw.trim();
        // remove markdown if any
        s = s
          .replace(/```json/g, "")
          .replace(/```/g, "")
          .trim();
        // try parse whole string as JSON
        try {
          payload = JSON.parse(s);
        } catch {
          payload = { text: s };
        }
      } else if (raw && typeof raw === "object") {
        // case B: raw already object (may be { text } or { command })
        payload = Object.assign({}, raw);
        // if payload.text is a JSON string, try parse it
        if (payload.text && typeof payload.text === "string") {
          const t = payload.text
            .trim()
            .replace(/```json/g, "")
            .replace(/```/g, "")
            .trim();
          if (/^\{[\s\S]*\}$/.test(t)) {
            try {
              const parsed = JSON.parse(t);
              // merge parsed JSON into payload (parsed wins)
              payload = Object.assign({}, payload, parsed);
            } catch {
              // keep as text if parse fails
            }
          }
        }
      } else {
        // fallback
        payload = { text: String(raw) };
      }

      // If still no payload, bail
      if (!payload) return;

      // If AI provided plain chat text, send it (but do not send JSON)
      if (payload.text && !payload.command) {
        try {
          bot.chat(String(payload.text).slice(0, 100));
        } catch (e) {
          console.log("Failed to send chat:", e);
        }
      }

      // If AI provided a command, validate and execute (with logging)
      if (payload.command) {
        console.log("Raw parsed command:", payload.command);

        const cmdData = validateCommand(
          String(payload.command).trim(),
          bot.username,
        );
        const action = decideCommand(cmdData);

        if (action === "REFUSE") {
          bot.chat("không thích đâu ~ (￣▽￣)");
          console.log("AI refused command");
          return;
        }

        if (!action) {
          bot.chat("hmm tôi không hiểu lắm (￣o￣)");
          console.log("Command blocked or invalid:", payload.command);
          return;
        }

        // Inform chat according to action type
        if (action.type === "give") {
          bot.chat(`oke, cho ${action.player} ít ${action.item} nè (●'◡'●)`);
        } else if (action.type === "tp") {
          bot.chat("ok tôi tới đây (￣▽￣)");
        } else if (action.type === "kill") {
          bot.chat("xin lỗi nha (￣▽￣;)");
        }

        // Log and execute the command (chat the command so server runs it)
        console.log("Executing command:", action.command);
        try {
          bot.chat(action.command);
        } catch (e) {
          console.log("Failed to run command:", e);
        }
      }
    } catch (err) {
      console.log("AI error:", err);
    }
  });
  // ---------------- end AI CHAT block ----------------

  // DETECT PLAYER NEARBY

  bot.on("physicsTick", () => {
    if (!bot.entity) return;

    const players = Object.values(bot.players);

    for (const p of players) {
      if (!p.entity) continue;

      if (p.username === bot.username) continue;

      const dist = bot.entity.position.distanceTo(p.entity.position);

      if (dist < 6 && !followTarget) {
        followPlayer(p);

        break;
      }
    }
  });

  // WANDER

  function startWander() {
    if (wanderInterval) clearInterval(wanderInterval);

    wanderInterval = setInterval(() => {
      if (followTarget || !homePos) return;

      const radius = 8;

      const x = homePos.x + (Math.random() * radius * 2 - radius);
      const z = homePos.z + (Math.random() * radius * 2 - radius);
      const y = homePos.y;

      bot.pathfinder.setGoal(new GoalNear(x, y, z, 2));
    }, 7000);
  }

  // FOLLOW PLAYER

  function followPlayer(player) {
    followTarget = player;

    const followInterval = setInterval(() => {
      if (!player.entity) return;

      const pos = player.entity.position;

      bot.lookAt(pos.offset(0, 1.6, 0), true);

      bot.pathfinder.setGoal(new GoalNear(pos.x, pos.y, pos.z, 2));
    }, 300);

    setTimeout(() => {
      clearInterval(followInterval);

      returnHome();

      followTarget = null;
    }, 6000);
  }

  function returnHome() {
    if (!homePos) return;

    bot.pathfinder.setGoal(new GoalNear(homePos.x, homePos.y, homePos.z, 1));
  }

  bot.on("end", () => {
    console.log("Mất kết nối, reconnect sau 5s");

    setTimeout(createBot, 5000);
  });

  bot.on("error", (err) => {
    console.log("Lỗi:", err);
  });
}

createBot();
