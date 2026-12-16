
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

app.post('/api/oracle', async (req, res) => {
  try {
    if (!process.env.OPENAI_API_KEY) {
      return res.status(503).json({ error: 'Oracle setup is not complete yet.' });
    }

    const allowed = new Set([
      'NFT collections and collecting',
      'TON ecosystem',
      'Telegram Gifts and digital collectibles',
      'Web3 community and creator journey'
    ]);

    const topic = allowed.has(req.body?.topic)
      ? req.body.topic
      : 'NFT collections and collecting';

    const name = typeof req.body?.name === 'string'
      ? req.body.name.replace(/[<>\u0000-\u001f]/g, '').slice(0, 32)
      : '';

    const language = req.body?.language === 'ru' ? 'Russian' : 'English';

    const prompt = `Create one original, entertaining, mystical Web3-themed prophecy. Topic: ${topic}. Optional alias: ${name || 'not provided'}. Write 45-75 words in ${language}, with vivid but friendly oracle style. Do not claim to know the future, promise profits, give buy/sell instructions, or present market speculation as fact. Make clear through tone that this is playful entertainment.`;

    const apiResponse = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
        input: prompt,
        max_output_tokens: 180
      })
    });

    const payload = await apiResponse.json();

    if (!apiResponse.ok) {
      console.error('OpenAI API error:', payload?.error?.message || apiResponse.status);
      return res.status(502).json({ error: 'The oracle could not answer right now. Please try again.' });
    }

    const prophecy = (payload.output || [])
      .flatMap(item => item.content || [])
      .filter(part => part.type === 'output_text')
      .map(part => part.text)
      .join('\n')
      .trim();

    if (!prophecy) {
      return res.status(502).json({ error: 'The oracle returned an empty prophecy. Please try again.' });
    }

    res.json({ prophecy });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

app.listen(port, () => console.log(`NFT Oracle server listening on ${port}`));
