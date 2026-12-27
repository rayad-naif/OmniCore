'use strict';

/** Starting points for new sites and funnels. `{{name}}` becomes the site name. */

const header = (button_text = '', button_link = '') => ({
  type: 'header',
  data: { logo_text: '{{name}}', button_text, button_link },
});
const footer = {
  type: 'footer',
  data: { text: '© {{name}}. All rights reserved.' },
};

const TEMPLATES = {
  website: {
    label: 'Business website',
    description: 'Home, About and Contact pages with a menu.',
    kind: 'website',
    pages: [
      {
        title: 'Home',
        path: '',
        blocks: [
          header('Contact us', '/contact'),
          {
            type: 'hero',
            data: {
              heading: 'Welcome to {{name}}',
              subheading:
                'Tell visitors what you do and why they’ll love it, in one or two sentences.',
              button_text: 'Get in touch',
              button_link: '/contact',
              align: 'center',
            },
          },
          {
            type: 'features',
            data: {
              heading: 'Why choose us',
              items: [
                {
                  title: 'Quality',
                  text: 'Describe what makes your work stand out.',
                },
                {
                  title: 'Fast',
                  text: 'Say how quickly customers get results.',
                },
                {
                  title: 'Friendly',
                  text: 'Explain how you look after people.',
                },
              ],
            },
          },
          {
            type: 'testimonials',
            data: {
              heading: 'What customers say',
              items: [
                {
                  quote: 'Wonderful service from start to finish.',
                  name: 'A happy customer',
                },
              ],
            },
          },
          {
            type: 'cta',
            data: {
              heading: 'Ready to get started?',
              text: 'We usually reply within a few hours.',
              button_text: 'Contact us',
              button_link: '/contact',
            },
          },
          footer,
        ],
      },
      {
        title: 'About',
        path: 'about',
        blocks: [
          header('Contact us', '/contact'),
          {
            type: 'text',
            data: {
              heading: 'About {{name}}',
              body: 'Share your story: how you started, who you help and what you believe in.',
            },
          },
          footer,
        ],
      },
      {
        title: 'Contact',
        path: 'contact',
        blocks: [
          header(),
          {
            type: 'form',
            data: {
              heading: 'Contact us',
              text: 'Send us a message and we’ll get back to you.',
              form_name: 'Contact',
              fields: ['name', 'email', 'phone', 'message'],
              button_text: 'Send',
              after: 'message',
              success: 'Thanks! We’ve got your message and will reply soon.',
            },
          },
          footer,
        ],
      },
    ],
  },
  lead_funnel: {
    label: 'Lead funnel',
    description:
      'An opt-in page for a free guide or offer, then a thank-you page.',
    kind: 'funnel',
    pages: [
      {
        title: 'Opt-in',
        path: '',
        blocks: [
          {
            type: 'hero',
            data: {
              heading: 'Get the free guide',
              subheading:
                'Say what they’ll learn and why it matters. Keep it short.',
              align: 'center',
            },
          },
          {
            type: 'form',
            data: {
              heading: 'Where should we send it?',
              form_name: 'Lead magnet',
              fields: ['name', 'email'],
              button_text: 'Send me the guide',
              tag: 'lead',
              after: 'next',
            },
          },
          {
            type: 'features',
            data: {
              items: [
                { title: 'Step-by-step', text: 'Easy to follow.' },
                { title: 'Free', text: 'No card needed.' },
                { title: 'Instant', text: 'Arrives in minutes.' },
              ],
            },
          },
        ],
      },
      {
        title: 'Thank you',
        path: 'thank-you',
        blocks: [
          {
            type: 'hero',
            data: {
              heading: 'Check your inbox!',
              subheading:
                'Your guide is on its way. While you wait, book a free call with us.',
              align: 'center',
            },
          },
          {
            type: 'booking',
            data: {
              heading: '',
              calendar_slug: '',
              button_text: 'Book a free call',
            },
          },
        ],
      },
    ],
  },
  event: {
    label: 'Event or webinar',
    description: 'A registration page and a confirmation page.',
    kind: 'funnel',
    pages: [
      {
        title: 'Register',
        path: '',
        blocks: [
          {
            type: 'hero',
            data: {
              heading: 'Free live workshop',
              subheading: 'Date, time and what attendees will walk away with.',
              align: 'center',
            },
          },
          {
            type: 'text',
            data: {
              heading: 'What you’ll learn',
              body: 'List the three or four key takeaways here.',
            },
          },
          {
            type: 'form',
            data: {
              heading: 'Save your seat',
              form_name: 'Event registration',
              fields: ['name', 'email', 'phone'],
              button_text: 'Register',
              tag: 'registered',
              after: 'next',
            },
          },
          {
            type: 'faq',
            data: {
              heading: 'Questions',
              items: [
                { q: 'Is it free?', a: 'Yes, completely free.' },
                {
                  q: 'Will there be a recording?',
                  a: 'Yes, registered attendees get the replay.',
                },
              ],
            },
          },
        ],
      },
      {
        title: 'Confirmed',
        path: 'confirmed',
        blocks: [
          {
            type: 'hero',
            data: {
              heading: 'You’re in! 🎉',
              subheading:
                'We’ve emailed you the details. Add it to your calendar so you don’t miss it.',
              align: 'center',
            },
          },
        ],
      },
    ],
  },
  sales: {
    label: 'Product sales funnel',
    description:
      'A sales page with pricing, an order step and a thank-you page.',
    kind: 'funnel',
    pages: [
      {
        title: 'Sales page',
        path: '',
        blocks: [
          {
            type: 'hero',
            data: {
              heading: 'The product that solves it',
              subheading: 'One sentence on the result your customer gets.',
              button_text: 'Order now',
              button_link: '#next',
              align: 'left',
            },
          },
          { type: 'video', data: { heading: 'See it in action', url: '' } },
          {
            type: 'pricing',
            data: {
              heading: 'Choose your plan',
              items: [
                {
                  name: 'Standard',
                  price: 'PKR 4,999',
                  features: 'Main product\nEmail support',
                  button_text: 'Order',
                  button_link: '#next',
                },
                {
                  name: 'Premium',
                  price: 'PKR 8,999',
                  features:
                    'Everything in Standard\nBonus pack\nPriority support',
                  button_text: 'Order',
                  button_link: '#next',
                },
              ],
            },
          },
          {
            type: 'testimonials',
            data: {
              heading: 'Loved by customers',
              items: [{ quote: 'Worth every rupee.', name: 'Verified buyer' }],
            },
          },
        ],
      },
      {
        title: 'Order',
        path: 'order',
        blocks: [
          {
            type: 'form',
            data: {
              heading: 'Complete your order',
              text: 'We’ll send a payment link by email or WhatsApp.',
              form_name: 'Order',
              fields: ['name', 'email', 'phone', 'message'],
              button_text: 'Place order',
              tag: 'customer',
              after: 'next',
            },
          },
        ],
      },
      {
        title: 'Thank you',
        path: 'thank-you',
        blocks: [
          {
            type: 'hero',
            data: {
              heading: 'Thank you for your order!',
              subheading:
                'We’ll be in touch shortly with your payment link and delivery details.',
              align: 'center',
            },
          },
        ],
      },
    ],
  },
  blank: {
    label: 'Blank',
    description: 'One empty page.',
    kind: 'website',
    pages: [
      {
        title: 'Home',
        path: '',
        blocks: [
          header(),
          { type: 'hero', data: { heading: '{{name}}', align: 'center' } },
          footer,
        ],
      },
    ],
  },
};

module.exports = { TEMPLATES };
