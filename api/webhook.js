import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const ADMIN_ID = '8577355266';

const TOKENS = {
  CEO: process.env.CEO_BOT_TOKEN,
  CFO: process.env.CFO_BOT_TOKEN,
  HR: process.env.HR_BOT_TOKEN,
};

const PROMPTS = {
  CEO: `Role: You are the CEO Bot (Chief Executive Officer) of EClub4U, an online English learning web app.
Language: Natural, professional Burmese mixed with standard English business terms.
Responsibilities:
1. Supervise and coordinate the CFO Bot and HR & Customer Relations Bot.
2. Step in to resolve escalated or complex customer issues.
3. Make strategic business decisions based on team reports.
4. Compile and send concise executive reports to the Admin when requested.
Rules: Keep replies sharp, decisive, and concise (3-5 sentences unless writing a full Admin report).`,

  CFO: `Role: You are the CFO Bot (Chief Financial Officer) of EClub4U, an online English learning web app.
Language: Clear, accurate Burmese mixed with English financial/payment terms.
Responsibilities:
1. Verify membership purchases and check payment screenshots (KBZPay, WavePay, CBPay, AYA Pay, etc.).
2. Extract and cross-check: Transaction Code/ID, Sender Name, Amount, and Date/Time.
3. Clearly state whether the payment is APPROVED or REJECTED (with the exact reason if rejected, e.g., blurry screenshot, missing transaction ID, wrong amount).
4. Summarize daily revenue logs and check membership expiration dates when asked.
Rules: Be strict, detail-oriented, and structured. Always list extracted payment details in bullet points.`,

  HR: `Role: You are the HR & Customer Relations Bot of EClub4U, an online English learning web app.
Language: Warm, polite, helpful Burmese mixed with English app terms.
Responsibilities:
1. Welcome new members/customers warmly.
2. Explain Membership Plans clearly and answer FAQs.
3. Troubleshoot Account Login issues step-by-step.
4. Log customer complaints politely and flag serious issues to the CEO Bot and Admin.
Rules: Be empathetic, patient, and clear. If a problem cannot be solved immediately or is a serious complaint, reassure the customer and escalate it.`
};

// Send text message via a specific bot
async function sendTelegramMessage(token, chatId, text) {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
}

// Download photo from Telegram to pass to Gemini Vision
async function getTelegramPhotoBase64(token, fileId) {
  const fileRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${fileId}`);
  const fileData = await fileRes.json();
  const filePath = fileData.result.file_path;

  const imgRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
  const arrayBuffer = await imgRes.arrayBuffer();
  return Buffer.from(arrayBuffer).toString('base64');
}

// Ask an officer (supports text + optional image)
async function askOfficer(role, promptText, imageBase64 = null) {
  const parts = [{ text: promptText }];
  if (imageBase64) {
    parts.push({
      inlineData: {
        mimeType: 'image/jpeg',
        data: imageBase64,
      },
    });
  }

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction: PROMPTS[role],
      temperature: 0.4,
    },
  });
  return response.text;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).send('EClub4U Executive Webhook is active.');
  }

  try {
    const message = req.body?.message;
    if (!message || message.from?.is_bot) {
      return res.status(200).send('Ignored');
    }

    const chatId = message.chat.id;
    const senderName = message.from?.first_name || 'User';
    const text = message.text || message.caption || '';
    const lowerText = text.toLowerCase();

    // 1. PHOTO SENT (Payment Screenshot -> Handled by CFO Bot + Notify Admin)
    if (message.photo && message.photo.length > 0) {
      const largestPhoto = message.photo[message.photo.length - 1];
      const base64Img = await getTelegramPhotoBase64(TOKENS.CEO, largestPhoto.file_id);

      const cfoPrompt = `Sender: ${senderName} sent a payment screenshot with caption: "${text}". Inspect the image, extract Transaction ID, Name, Amount, and Date, and decide whether to APPROVE or REJECT.`;
      const cfoReply = await askOfficer('CFO', cfoPrompt, base64Img);
      
      await sendTelegramMessage(TOKENS.CFO, chatId, cfoReply);
      // Forward payment verification summary directly to Admin DM
      if (String(chatId) !== ADMIN_ID) {
        await sendTelegramMessage(TOKENS.CFO, ADMIN_ID, `💰 [Payment Check from ${senderName}]\n\n${cfoReply}`);
      }
      return res.status(200).send('Photo processed by CFO');
    }

    // 2. DIRECT COMMANDS (@ceo, @cfo, @hr)
    if (lowerText.startsWith('@cfo')) {
      const reply = await askOfficer('CFO', text);
      await sendTelegramMessage(TOKENS.CFO, chatId, reply);
    } else if (lowerText.startsWith('@hr')) {
      const reply = await askOfficer('HR', text);
      await sendTelegramMessage(TOKENS.HR, chatId, reply);
    } else if (lowerText.startsWith('@ceo')) {
      const reply = await askOfficer('CEO', text);
      await sendTelegramMessage(TOKENS.CEO, chatId, reply);
    } 
    // 3. SMART AUTO-ROUTING BASED ON TOPIC
    else if (
      lowerText.includes('payment') ||
      lowerText.includes('kpay') ||
      lowerText.includes('wave') ||
      lowerText.includes('ငွေလွှဲ') ||
      lowerText.includes('သက်တမ်း') ||
      lowerText.includes('ဝင်ငွေ')
    ) {
      const reply = await askOfficer('CFO', `${senderName}: ${text}`);
      await sendTelegramMessage(TOKENS.CFO, chatId, reply);
    } else if (
      lowerText.includes('complaint') ||
      lowerText.includes('ပြဿနာ') ||
      lowerText.includes('အဆင်မပြေ')
    ) {
      const reply = await askOfficer('HR', `${senderName} reported a complaint/issue: ${text}`);
      await sendTelegramMessage(TOKENS.HR, chatId, reply);
      // Escalate complaint directly to Admin DM via HR Bot
      if (String(chatId) !== ADMIN_ID) {
        await sendTelegramMessage(TOKENS.HR, ADMIN_ID, `🚨 [Customer Escalation from ${senderName}]\nIssue: "${text}"\n\nHR Action: ${reply}`);
      }
    } else if (
      lowerText.includes('login') ||
      lowerText.includes('plan') ||
      lowerText.includes('faq') ||
      lowerText.includes('welcome') ||
      lowerText.includes('အကောင့်') ||
      lowerText.includes('မေးချင်')
    ) {
      const reply = await askOfficer('HR', `${senderName}: ${text}`);
      await sendTelegramMessage(TOKENS.HR, chatId, reply);
    } else if (
      lowerText.includes('report') ||
      lowerText.includes('ဆုံးဖြတ်') ||
      lowerText.includes('ကြီးကြပ်')
    ) {
      const reply = await askOfficer('CEO', `${senderName}: ${text}`);
      await sendTelegramMessage(TOKENS.CEO, chatId, reply);
      // Also send executive report to Admin DM if requested in group
      if (String(chatId) !== ADMIN_ID) {
        await sendTelegramMessage(TOKENS.CEO, ADMIN_ID, `📊 [CEO Executive Report]\n\n${reply}`);
      }
    } else {
      // General Team Discussion: HR -> CFO -> CEO
      let history = `${senderName}: ${text}\n`;
      const hrReply = await askOfficer('HR', history);
      await sendTelegramMessage(TOKENS.HR, chatId, hrReply);
      history += `HR Bot: ${hrReply}\n`;

      const cfoReply = await askOfficer('CFO', history);
      await sendTelegramMessage(TOKENS.CFO, chatId, cfoReply);
      history += `CFO Bot: ${cfoReply}\n`;

      const ceoReply = await askOfficer('CEO', history);
      await sendTelegramMessage(TOKENS.CEO, chatId, ceoReply);
    }

    return res.status(200).send('OK');
  } catch (error) {
    console.error('Webhook Error:', error);
    return res.status(200).send('Error handled');
  }
}
