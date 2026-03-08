require("dotenv").config();

const { GoogleGenAI } = require("@google/genai");

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

let history = [];

const allowedItems = [
  "coal",
  "iron_ingot",
  "iron_ore",
  "copper_ore",
  "copper_ingot",
  "stone",
  "cobblestone",
  "dirt",
  "sand",
];

function trimHistory() {
  if (history.length > 6) history.shift();
}

function validateCommand(command, botName) {
  if (!command) return null;

  const parts = command.split(" ");
  const base = parts[0].replace("/", "");

  if (base === "give") {
    const player = parts[1];
    const item = parts[2];
    const amount = parseInt(parts[3]) || 1;

    if (!allowedItems.includes(item)) return null;
    if (amount > 10) return null;

    return {
      type: "give",
      player,
      item,
      amount,
      command: `/give ${player} ${item} ${amount}`,
    };
  }

  if (base === "tp") {
    const target = parts[1];

    return {
      type: "tp",
      target,
      command: `/tp ${botName} ${target}`,
    };
  }

  if (base === "kill") {
    const target = parts[1];

    if (target === botName) return null;

    return {
      type: "kill",
      target,
      command: `/kill ${target}`,
    };
  }

  if (base === "weather") {
    if (["clear", "rain", "thunder"].includes(parts[1])) {
      return {
        type: "weather",
        command,
      };
    }
  }

  if (base === "time") {
    if (parts[1] === "set") {
      return {
        type: "time",
        command,
      };
    }
  }

  return null;
}

function decideCommand(cmdData) {
  if (!cmdData) return null;

  const chance = Math.random();

  if (chance < 0.7) return cmdData;

  return "REFUSE";
}

async function askGemini(message, username) {
  try {
    const context = history.map((h) => `${h.user}: ${h.msg}`).join("\n");

    const prompt = `
Bạn là PyBot thân thiện trong server Minecraft.

Nếu chỉ nói chuyện → trả lời bình thường.

Nếu cần thực hiện hành động → trả JSON dạng:

{
"command":"/give Steve coal 3"
}

KHÔNG dùng markdown.
KHÔNG dùng \`\`\`json.

Lệnh được phép:

/give <player> <item> <amount>
/tp <player>
/kill <player>
/weather clear|rain|thunder
/time set day|night

Không cho item quý như diamond.

History:
${context}

Player: ${username}
Message: ${message}
`;

    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
    });

    let text = response.text.trim();

    // remove markdown code block nếu AI vẫn dùng
    text = text
      .replace(/```json/g, "")
      .replace(/```/g, "")
      .trim();

    let data;

    try {
      data = JSON.parse(text);
    } catch {
      data = { text };
    }

    history.push({
      user: username,
      msg: message,
    });

    trimHistory();

    return data;
  } catch (err) {
    console.log("Gemini error:", err);
    return null;
  }
}

module.exports = {
  askGemini,
  validateCommand,
  decideCommand,
};
