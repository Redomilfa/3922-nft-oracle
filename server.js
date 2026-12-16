import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import 'dotenv/config';

const app = express();
const port = process.env.PORT || 3000;
app.set('trust proxy', 1);

// Public website (3922.ton) calls this API from a separate origin.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS, GET');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '8kb' }));
app.use(express.static('public'));
app.get('/health', (_req, res) => res.json({ ok: true }));

app.use('/api/', rateLimit({
  windowMs: 60_000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Please wait a moment before asking the oracle again.' }
}));

const allowedTopics = new Set([
  'NFT collections and collecting',
  'TON ecosystem',
  'Telegram Gifts and digital collectibles',
  'Web3 community and creator journey'
]);

// Shared generator used directly by both the website API and Telegram bot.
// This avoids an unnecessary HTTP request from the bot back into the same server.
async function generateProphecy({ topic, name = '', language = 'en' }) {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('Oracle setup is not complete yet.');
  }

  const safeTopic = allowedTopics.has(topic)
    ? topic
    : 'NFT collections and collecting';

  const safeName = typeof name === 'string'
    ? name.replace(/[<>\u0000-\u001f]/g, '').slice(0, 32)
    : '';

  const outputLanguage = language === 'ru' ? 'Russian' : 'English';

  const prompt = `Write one short, clear, easy-to-understand Web3-themed playful prophecy in ${outputLanguage}. Topic: ${safeTopic}. Optional alias: ${safeName || 'not provided'}. Keep it to 25-40 words. Use simple everyday language and concrete ideas. Give exactly one main prediction and one brief practical, positive piece of advice. Avoid long introductions, complicated metaphors, vague mystical phrases, lists, and repetition. Do not claim to know the future, promise profits, give buy/sell instructions, or present market speculation as fact. This is entertainment, not a factual forecast.`;

  const apiResponse = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
      input: prompt,
      max_output_tokens: 110
    })
  });

  const payload = await apiResponse.json();

  if (!apiResponse.ok) {
    console.error('OpenAI API error:', payload?.error?.message || apiResponse.status);
    throw new Error('The oracle could not answer right now. Please try again.');
  }

  const prophecy = (payload.output || [])
    .flatMap(item => item.content || [])
    .filter(part => part.type === 'output_text')
    .map(part => part.text)
    .join('\n')
    .trim();

  if (!prophecy) {
    throw new Error('The oracle returned an empty prophecy. Please try again.');
  }

  return prophecy;
}

app.post('/api/oracle', async (req, res) => {
  try {
    const prophecy = await generateProphecy(req.body || {});
    res.json({ prophecy });
  } catch (error) {
    console.error('Oracle API error:', error.message);
    const status = error.message === 'Oracle setup is not complete yet.' ? 503 : 502;
    res.status(status).json({ error: error.message || 'Something went wrong. Please try again.' });
  }
});

app.listen(port, () => console.log(`NFT Oracle server listening on ${port}`));

// Telegram bot integration
const telegramToken = process.env.BOT_TOKEN;

if (telegramToken) {
  const tgUrl = `https://api.telegram.org/bot${telegramToken}`;
  let tgOffset = 0;
  const tgLanguages = new Map();

  const tgTopics = [
    'NFT collections and collecting',
    'TON ecosystem',
    'Telegram Gifts and digital collectibles',
    'Web3 community and creator journey'
  ];

  async function tgCall(method, body = {}) {
    const response = await fetch(`${tgUrl}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.description || 'Telegram API error');
    return data.result;
  }

  async function tgSend(chatId, text, replyMarkup) {
    return tgCall('sendMessage', {
      chat_id: chatId,
      text,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {})
    });
  }

  async function handleTelegramUpdate(update) {
    if (update.message) {
      const chatId = update.message.chat.id;
      const message = (update.message.text || '').trim();

      if (message === '/start') {
        return tgSend(chatId, 'Welcome to NFT Oracle! Choose your language / Выберите язык:', {
          inline_keyboard: [[
            { text: '🇬🇧 English', callback_data: 'lang|en' },
            { text: '🇷🇺 Русский', callback_data: 'lang|ru' }
          ]]
        });
      }

      return tgSend(chatId, 'Send /start to begin your prediction.');
    }

    if (update.callback_query) {
      const query = update.callback_query;
      const chatId = query.message.chat.id;
      await tgCall('answerCallbackQuery', { callback_query_id: query.id });

      const [action, value] = query.data.split('|');

      if (action === 'lang') {
        tgLanguages.set(chatId, value);
        const labels = value === 'ru'
          ? ['NFT коллекции', 'Экосистема TON', 'Подарки Telegram', 'Сообщество Web3']
          : ['NFT collections', 'TON ecosystem', 'Telegram Gifts', 'Web3 community'];

        return tgSend(chatId,
          value === 'ru' ? 'Выбери тему предсказания:' : 'Choose your prophecy topic:',
          {
            inline_keyboard: labels.map((label, index) => [{
              text: label,
              callback_data: `topic|${index}`
            }])
          }
        );
      }

      if (action === 'topic') {
        const index = Number(value);
        if (!Number.isInteger(index) || !tgTopics[index]) return;

        const language = tgLanguages.get(chatId) || 'en';

        await tgSend(chatId, language === 'ru'
          ? '🔮 Oracle готовит твоё предсказание...'
          : '🔮 The Oracle is preparing your prophecy...');

        try {
          const prophecy = await generateProphecy({
            topic: tgTopics[index],
            language
          });

          await tgSend(chatId, `🔮 ${prophecy}`);
        } catch (error) {
          console.error('Oracle Telegram generation failed:', error.message);
          await tgSend(chatId, language === 'ru'
            ? 'Не удалось получить предсказание. Попробуй немного позже.'
            : 'Could not get a prophecy. Please try again later.');
        }
      }
    }
  }

  async function telegramPolling() {
    while (true) {
      try {
        const updates = await tgCall('getUpdates', {
          offset: tgOffset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query']
        });

        for (const update of updates) {
          tgOffset = update.update_id + 1;
          await handleTelegramUpdate(update);
        }
      } catch (error) {
        console.error('Telegram polling error:', error.message);
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
  }

  telegramPolling();
}
