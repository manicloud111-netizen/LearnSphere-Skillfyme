
import { writeFile } from 'node:fs/promises';

const base = 'http://localhost:9101';
const courseId = '6aed81126c1dcccd43f345e6';
const expectedTitle = 'Full-Stack React & Node.js Development';

const modulesSpec = [
  ['JavaScript Fundamentals', 'Modern JavaScript foundations', [
    'JavaScript syntax, variables and data types',
    'Operators, conditions and loops',
    'Functions, scope and closures',
    'Arrays, objects and modern syntax',
    'Asynchronous JavaScript and promises'
  ]],
  ['React 18 Fundamentals', 'React component-based development', [
    'React and the component model',
    'JSX and rendering elements',
    'Props and component composition',
    'Event handling and forms',
    'Lists, keys and conditional rendering'
  ]],
  ['Components, Hooks and State Management', 'Reusable components and application state', [
    'Component design and reusable patterns',
    'useState and state updates',
    'useEffect and side effects',
    'Context API and shared state',
    'Custom hooks and state architecture'
  ]],
  ['Node.js and Express', 'Backend development and REST APIs', [
    'Node.js runtime and npm',
    'Modules, events and file operations',
    'Express application structure',
    'REST routes, middleware and validation',
    'Error handling and API design'
  ]],
  ['MongoDB and Mongoose', 'Database design and persistence', [
    'Document databases and MongoDB basics',
    'Collections, documents and CRUD',
    'Mongoose schemas and models',
    'Validation, queries and relationships',
    'Indexes and data modelling'
  ]],
  ['Full-Stack API Integration', 'Connecting frontend and backend', [
    'HTTP, JSON and REST conventions',
    'Calling APIs with fetch and Axios',
    'Loading, error and empty states',
    'Forms and server-side validation',
    'Pagination, filtering and integration patterns'
  ]],
  ['Authentication and Security', 'Application authentication and security', [
    'Authentication versus authorization',
    'Password hashing and secure credentials',
    'Sessions, JWT and token handling',
    'Protected routes and role-based access',
    'CORS, input validation and common web risks'
  ]],
  ['Testing, Deployment and Production', 'Testing and production operations', [
    'Unit and component testing',
    'API and integration testing',
    'Environment configuration and secrets',
    'Production builds and deployment',
    'Logging, monitoring and maintenance'
  ]]
];

function makeLesson(moduleTitle, title) {
  return {
    title,
    description: `Learn ${title.toLowerCase()} and apply it in a full-stack application.`,
    content: `## ${title}

This lesson is part of ${moduleTitle}.

### Learning objectives
- Understand the fundamental concepts.
- Explain the relevant APIs and terminology.
- Apply the concept in a practical application.
- Identify common mistakes and solutions.

### Lesson explanation
Begin by understanding the problem this topic solves. Review the relevant syntax, tools and APIs. Follow the flow of data through the application and identify the responsibilities of each component.

Use small, reusable functions and components. Keep business logic separate from presentation and data access. Validate inputs and handle errors explicitly.

### Practical implementation
1. Create a small example demonstrating the topic.
2. Implement the main functionality.
3. Add validation and error handling.
4. Test normal and edge cases.
5. Refactor and document the implementation.

### Exercise
Build a small practical feature related to ${title}. Include a working implementation, validation, and a README explaining how to run and test it.

### Key takeaway
Write clear, maintainable and testable code. Understand the reason behind each implementation decision.`,
    videoUrl: '',
    duration: '30 min',
    resources: [
      {
        title: 'MDN Web Docs',
        url: 'https://developer.mozilla.org/'
      },
      {
        title: 'Official Documentation',
        url: 'https://react.dev/learn'
      }
    ],
    quiz: [
      {
        question: `What is the best approach when implementing ${title}?`,
        options: [
          'Understand the requirements and build a testable solution',
          'Skip validation and testing',
          'Put all logic into one large file',
          'Deploy without testing'
        ],
        correctAnswer: 0,
        explanation: 'Understanding requirements and testing the implementation leads to reliable and maintainable software.'
      }
    ]
  };
}

const curriculum = modulesSpec.map(([title, description, topics], index) => ({
  title,
  description,
  order: index + 1,
  lessons: topics.length,
  duration: '2.5 hours',
  topics,
  lessonContent: topics.map(topic => makeLesson(title, topic))
}));

// Validate curriculum before making changes.
const lessonCount = curriculum.reduce(
  (total, module) => total + module.lessonContent.length, 0
);

if (curriculum.length !== 8 || lessonCount !== 40) {
  throw new Error('Curriculum validation failed.');
}

// Confirm the exact target course.
const response = await fetch(`${base}/api/v1/courses/${courseId}`);

if (!response.ok) {
  throw new Error(`Course lookup failed: HTTP ${response.status}`);
}

const existing = await response.json();

if (
  String(existing._id) !== courseId ||
  existing.title !== expectedTitle
) {
  throw new Error('Course identity check failed. No changes made.');
}

if (Array.isArray(existing.modules) && existing.modules.length > 0) {
  throw new Error('Course already contains modules. No changes made.');
}

// Save backup before updating.
const backupPath = './react-course-backup-before-curriculum.json';

await writeFile(
  backupPath,
  JSON.stringify(existing, null, 2),
  'utf8'
);

console.log(`Backup saved: ${backupPath}`);

// Update only the modules field.
const updateResponse = await fetch(
  `${base}/api/v1/courses/${courseId}`,
  {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      modules: curriculum
    })
  }
);

if (!updateResponse.ok) {
  throw new Error(
    `Update failed: HTTP ${updateResponse.status}: ${await updateResponse.text()}`
  );
}

// Verify saved curriculum.
const saved = await updateResponse.json();

const savedLessons = (saved.modules || []).reduce(
  (total, module) => total + (module.lessonContent || []).length,
  0
);

if (saved.modules.length !== 8 || savedLessons !== 40) {
  throw new Error('Saved curriculum verification failed.');
}

console.log('SUCCESS: Curriculum saved.');
console.log(`Course: ${saved.title}`);
console.log(`Modules: ${saved.modules.length}`);
console.log(`Lessons: ${savedLessons}`);
console.log(`Backup: ${backupPath}`);
