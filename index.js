const express = require('express');
const fs = require('fs');
const path = require('path');
const { Resend } = require('resend');
require('dotenv').config();

const resend = new Resend(process.env.RESEND_API_KEY);

const app = express();
app.use(express.json());
app.use(express.static(__dirname));

const leadsFilePath = path.join(__dirname, 'leads.json');

// 🔹 Create new conversation
function createNewConversation() {
  return {
    step: 'start',
    category: '',
    lead: {
      issue: '',
      name: '',
      phone: '',
      zipCode: '',
      systemType: '',
      preferredTime: ''
    }
  };
}

// 🔹 Store all user conversations
let conversations = {};

function getConversation(userId) {
  if (!conversations[userId]) {
    conversations[userId] = createNewConversation();
  }
  return conversations[userId];
}

// 🔹 Classification
function classifyMessage(message) {
  const text = message.toLowerCase();

  if (
    text.includes('gas') ||
    text.includes('no heat') ||
    text.includes('no ac') ||
    text.includes('not cooling') ||
    text.includes('not heating')
  ) return 'emergency';

  if (
    text.includes('quote') ||
    text.includes('replace') ||
    text.includes('new')
  ) return 'quote';

  return 'service';
}

// 🔹 Validation
function isValidName(name) {
  return name.trim().length >= 2;
}

function isValidPhone(phone) {
  return phone.replace(/\D/g, '').length >= 10;
}

function isValidZipCode(zip) {
  return /^\d{5}$/.test(zip.trim());
}

// 🔹 Save lead to file
function saveLead(category, lead) {
  let existing = [];

  if (fs.existsSync(leadsFilePath)) {
    const data = fs.readFileSync(leadsFilePath, 'utf8');
    if (data.trim()) {
      existing = JSON.parse(data);
    }
  }

  const newLead = {
    category,
    ...lead,
    createdAt: new Date().toISOString()
  };

  existing.push(newLead);

  fs.writeFileSync(leadsFilePath, JSON.stringify(existing, null, 2));

  console.log('Lead saved');

  return newLead;
}

// 🔹 Send email with Resend
async function sendLeadEmail(savedLead) {
  try {
    await resend.emails.send({
      from: 'onboarding@resend.dev',
      to: process.env.NOTIFY_EMAIL,
      subject: `New HVAC Lead - ${savedLead.category.toUpperCase()}`,
      text: `
New HVAC Lead

Category: ${savedLead.category}
Issue: ${savedLead.issue}
Name: ${savedLead.name}
Phone: ${savedLead.phone}
Zip Code: ${savedLead.zipCode}
System Type: ${savedLead.systemType || 'N/A'}
Preferred Time: ${savedLead.preferredTime || 'N/A'}
Created At: ${savedLead.createdAt}
      `
    });

    console.log('Email sent successfully');
  } catch (err) {
    console.error('Email error:', err);
  }
}

// 🔹 Main route
app.post('/chat', async (req, res) => {
  const { message, userId } = req.body;

  if (!userId) {
    return res.json({ error: 'userId required' });
  }

  let conversation = getConversation(userId);
  const msg = (message || '').trim();

  console.log(userId, msg, conversation.step);

  if (msg.toLowerCase() === 'reset') {
    conversations[userId] = createNewConversation();
    return res.json({
      reply: 'Conversation reset. What is going on with your system?'
    });
  }

  if (conversation.step === 'done') {
    conversations[userId] = createNewConversation();
    conversation = getConversation(userId);
  }

  if (conversation.step === 'start') {
    const category = classifyMessage(msg);

    conversation.category = category;
    conversation.lead.issue = msg;
    conversation.step = 'collect_name';

    return res.json({
      reply: 'What is your name?'
    });
  }

  if (conversation.step === 'collect_name') {
    if (!isValidName(msg)) {
      return res.json({ reply: 'Enter a valid name.' });
    }

    conversation.lead.name = msg;
    conversation.step = 'collect_phone';

    return res.json({
      reply: 'Phone number?'
    });
  }

  if (conversation.step === 'collect_phone') {
    if (!isValidPhone(msg)) {
      return res.json({ reply: 'Enter valid phone (10 digits).' });
    }

    conversation.lead.phone = msg;
    conversation.step = 'collect_zip';

    return res.json({
      reply: 'Zip code?'
    });
  }

  if (conversation.step === 'collect_zip') {
    if (!isValidZipCode(msg)) {
      return res.json({ reply: 'Enter valid 5-digit zip.' });
    }

    conversation.lead.zipCode = msg;

    if (conversation.category === 'emergency') {
      conversation.step = 'done';

      const saved = saveLead(conversation.category, conversation.lead);
      await sendLeadEmail(saved);

      return res.json({
        reply: 'Emergency request sent. We will contact you ASAP.'
      });
    }

    if (conversation.category === 'quote') {
      conversation.step = 'collect_system_type';
      return res.json({
        reply: 'What system do you need?'
      });
    }

    conversation.step = 'collect_time';
    return res.json({
      reply: 'Preferred appointment time?'
    });
  }

  if (conversation.step === 'collect_system_type') {
    conversation.lead.systemType = msg;
    conversation.step = 'collect_time';

    return res.json({
      reply: 'Preferred time?'
    });
  }

  if (conversation.step === 'collect_time') {
    conversation.lead.preferredTime = msg;
    conversation.step = 'done';

    const saved = saveLead(conversation.category, conversation.lead);
    await sendLeadEmail(saved);

    return res.json({
      reply: 'Lead submitted successfully.'
    });
  }

  return res.json({
    reply: 'Something went wrong.'
  });
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});