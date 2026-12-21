
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { courseApi, enrollmentApi } from '../utils/api.js';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle,
  ChevronDown,
  Clock,
  Menu,
  Play,
  Video,
} from 'lucide-react';

import LoadingSpinner from '../components/common/LoadingSpinner.jsx';

// Displays lesson content with basic Markdown formatting.
function LessonContent({ content }) {
  if (!content) {
    return (
      <p className="text-sm text-gray-400">
        Lesson content is being prepared.
      </p>
    );
  }

  const lines = String(content).split('\n');
  const elements = [];
  let paragraph = [];
  let codeLines = [];
  let inCodeBlock = false;

  const flushParagraph = () => {
    if (paragraph.length) {
      elements.push(
        <p key={`p-${elements.length}`} className="text-sm text-gray-300 leading-7 mb-4">
          {paragraph.join(' ')}
        </p>
      );
      paragraph = [];
    }
  };

  lines.forEach((line) => {
    if (line.trim().startsWith('```')) {
      flushParagraph();

      if (inCodeBlock) {
        elements.push(
          <pre
            key={`code-${elements.length}`}
            className="bg-gray-950 border border-gray-700 rounded-lg p-4 mb-4 overflow-x-auto text-sm text-emerald-300"
          >
            <code>{codeLines.join('\n')}</code>
          </pre>
        );
        codeLines = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      return;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      return;
    }

    if (!line.trim()) {
      flushParagraph();
      return;
    }

    if (/^#{1,3}\s/.test(line)) {
      flushParagraph();
      elements.push(
        <h3 key={`h-${elements.length}`} className="text-lg font-bold text-white mt-6 mb-3">
          {line.replace(/^#{1,3}\s/, '')}
        </h3>
      );
      return;
    }

    if (/^[-*]\s/.test(line)) {
      flushParagraph();
      elements.push(
        <div key={`li-${elements.length}`} className="flex gap-2 mb-2 text-sm text-gray-300">
          <span className="text-brand-300">•</span>
          <span>{line.replace(/^[-*]\s/, '')}</span>
        </div>
      );
      return;
    }

    paragraph.push(line);
  });

  flushParagraph();

  if (inCodeBlock && codeLines.length) {
    elements.push(
      <pre key="final-code" className="bg-gray-950 border border-gray-700 rounded-lg p-4 mb-4 overflow-x-auto text-sm text-emerald-300">
        <code>{codeLines.join('\n')}</code>
      </pre>
    );
  }

  return <div>{elements}</div>;
}

export default function LearningPlayerPage() {
  const { courseId } = useParams();
  const queryClient = useQueryClient();
  const [isSavingProgress, setIsSavingProgress] = useState(false);
  const [progressError, setProgressError] = useState('');

  const [activeLesson, setActiveLesson] = useState(0);
  const [completedLessons, setCompletedLessons] = useState([]);
  const [expandedModules, setExpandedModules] = useState([0]);
  const [showSidebar, setShowSidebar] = useState(true);
  const [selectedAnswers, setSelectedAnswers] = useState({});

  const {
    data: courseData,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['course', courseId],
    queryFn: () => courseApi.get(courseId).then((r) => r.data),
    retry: 1,
  });
  const {
  data: enrollmentData,
  isLoading: isEnrollmentLoading,
} = useQuery({
  queryKey: ['enrollments', 'me'],
  queryFn: () => enrollmentApi.myEnrollments().then((r) => r.data),
  retry: 1,
});

const enrollmentList =
  enrollmentData?.enrollments ??
  (Array.isArray(enrollmentData) ? enrollmentData : []);

const enrollment = enrollmentList.find(
  (item) => String(item.courseId) === String(courseId)
);

useEffect(() => {
  if (enrollment) {
    setCompletedLessons(
      Array.isArray(enrollment.completedLessons)
        ? enrollment.completedLessons
        : []
    );
  }
}, [enrollment?.id]);

  const course = courseData;
  const modules = Array.isArray(course?.modules) ? course.modules : [];

  // Use detailed lessonContent when available.
  // Use topics as a fallback for modules not yet populated.
  const lessons = useMemo(
    () =>
      modules.flatMap((module, moduleIndex) => {
        if (
          Array.isArray(module.lessonContent) &&
          module.lessonContent.length > 0
        ) {
          return module.lessonContent.map((lesson, topicIndex) => ({
                ...lesson,
                lessonId: String(lesson._id || lesson.id || `${moduleIndex}-${String(lesson.slug || topicIndex)}`),
                                             
  title: lesson.title || `Lesson ${topicIndex + 1}`,
            moduleTitle: module.title,
            moduleIndex,
            topicIndex,
            duration: lesson.duration || '15 min',
          }));
        }

       return (module.topics || []).map((topic, topicIndex) => ({
          lessonId: `${moduleIndex}-${topicIndex}`,
          title: topic,
          moduleTitle: module.title,
          moduleIndex,
          topicIndex,
          duration: '15 min',
          description: '',
          content: '',
          resources: [],
          quiz: [],
        }));
      }),
    [modules]
  );

  const currentLesson = lessons[activeLesson];

  const progress = lessons.length
  ? Math.min(
      100,
      Math.round(
        (completedLessons.length / lessons.length) * 100
      )
    )
  : 0;

const isCurrentLessonCompleted =
  currentLesson &&
  completedLessons.includes(currentLesson.lessonId);

  const selectLesson = (index) => {
    if (index >= 0 && index < lessons.length) {
      setActiveLesson(index);
    }
  };

  const toggleModule = (index) => {
    setExpandedModules((previous) =>
      previous.includes(index)
        ? previous.filter((item) => item !== index)
        : [...previous, index]
    );
  };

  const markComplete = async () => {
  if (!currentLesson || !enrollment || isSavingProgress) return;

  const lessonId = currentLesson.lessonId;

  if (completedLessons.includes(lessonId)) return;

  const updatedLessons = [...completedLessons, lessonId];

  setIsSavingProgress(true);
  setProgressError('');

  try {
    const response = await enrollmentApi.progress(enrollment.id, {
      completedLessons: updatedLessons,
      totalLessons: lessons.length,
    });

    const savedLessons =
      response.data.completedLessons || updatedLessons;

    setCompletedLessons(savedLessons);

    await queryClient.invalidateQueries({
      queryKey: ['enrollments', 'me'],
    });

    if (activeLesson < lessons.length - 1) {
      setActiveLesson((previous) => previous + 1);
    }
  } catch (error) {
    console.error('Unable to save lesson progress:', error);

    setProgressError(
      error.response?.data?.error ||
      'Unable to save progress. Please try again.'
    );
  } finally {
    setIsSavingProgress(false);
  }
};

  const chooseAnswer = (answerIndex) => {
    setSelectedAnswers((previous) => ({
      ...previous,
      [activeLesson]: answerIndex,
    }));
  };

  if (isLoading) return <LoadingSpinner fullScreen />;

  if (isError || !course) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center">
        <h2 className="text-xl font-bold text-gray-900">
          Course unavailable
        </h2>
        <Link to="/dashboard" className="text-brand-600 mt-4">
          Return to Dashboard
        </Link>
      </div>
    );
  }

  const quiz = Array.isArray(currentLesson?.quiz)
    ? currentLesson.quiz
    : [];

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <header className="h-16 border-b border-gray-800 flex items-center justify-between px-4 lg:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <Link to="/dashboard" className="text-gray-400 hover:text-white">
            <ArrowLeft size={20} />
          </Link>

          <div className="min-w-0">
            <h1 className="font-bold text-sm truncate">
              {course.title}
            </h1>
            <p className="text-xs text-gray-400">Learning Player</p>
          </div>
        </div>

        <button
          onClick={() => setShowSidebar((value) => !value)}
          className="p-2 rounded-lg hover:bg-gray-800"
          aria-label="Toggle lesson navigation"
        >
          <Menu size={20} />
        </button>
      </header>

      <div className="h-1 bg-gray-800">
        <div
          className="h-full bg-brand-500 transition-all"
          style={{ width: `${progress}%` }}
        />
      </div>

      <div className="flex flex-col lg:flex-row">
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-10">
          <div className="max-w-4xl mx-auto">
            <div className="flex items-center justify-between mb-5">
              <span className="text-xs font-semibold text-brand-300 uppercase tracking-wider">
                {currentLesson?.moduleTitle || 'Course introduction'}
              </span>

              <span className="text-xs text-gray-400">
                {completedLessons.length} / {lessons.length} completed
              </span>
            </div>

            {/* Video area */}
            <div className="aspect-video bg-gray-900 border border-gray-800 rounded-2xl flex flex-col items-center justify-center text-center p-6 overflow-hidden">
              {currentLesson?.videoUrl ? (
                <video
                  key={currentLesson.videoUrl}
                  src={currentLesson.videoUrl}
                  controls
                  className="w-full h-full object-contain"
                >
                  Your browser does not support video playback.
                </video>
              ) : (
                <>
                  <div className="w-16 h-16 rounded-2xl bg-brand-500/20 flex items-center justify-center mb-4">
                    <Video size={32} className="text-brand-300" />
                  </div>

                  <h2 className="text-lg font-bold mb-2">
                    Lesson learning area
                  </h2>

                  <p className="text-sm text-gray-400 max-w-md">
                    No video has been added to this lesson yet.
                    Read the lesson material and complete the quiz below.
                  </p>
                </>
              )}
            </div>

            {/* Lesson title */}
            <div className="mt-7">
              <div className="flex flex-wrap items-center gap-3 text-xs text-gray-400 mb-2">
                <span>
                  LESSON {activeLesson + 1} OF {lessons.length}
                </span>
                {currentLesson?.duration && (
                  <span className="flex items-center gap-1">
                    <Clock size={13} />
                    {currentLesson.duration}
                  </span>
                )}
              </div>

              <h2 className="text-2xl font-extrabold">
                {currentLesson?.title || 'No lessons available'}
              </h2>

              <p className="text-sm text-gray-400 mt-2">
                {currentLesson?.moduleTitle}
              </p>
            </div>

            {/* Lesson description */}
            {currentLesson?.description && (
              <div className="mt-6 p-5 rounded-xl bg-gray-900 border border-gray-800">
                <h3 className="font-bold mb-2">About this lesson</h3>
                <p className="text-sm text-gray-300 leading-7">
                  {currentLesson.description}
                </p>
              </div>
            )}

            {/* Detailed lesson material */}
            {currentLesson?.content && (
              <div className="mt-6 p-5 sm:p-7 rounded-xl bg-gray-900 border border-gray-800">
                <div className="flex items-center gap-2 mb-5">
                  <BookOpen size={19} className="text-brand-300" />
                  <h3 className="font-bold text-lg">Lesson material</h3>
                </div>

                <LessonContent content={currentLesson.content} />
              </div>
            )}

            {/* Learning resources */}
            {currentLesson?.resources?.length > 0 && (
              <div className="mt-6 p-5 rounded-xl bg-gray-900 border border-gray-800">
                <h3 className="font-bold mb-4">Learning resources</h3>

                <div className="space-y-3">
                  {currentLesson.resources.map((resource, index) => (
                    <a
                      key={index}
                      href={resource.url}
                      target="_blank"
                      rel="noreferrer"
                      className="block text-sm text-brand-300 hover:text-brand-200 underline"
                    >
                      {resource.title || resource.url}
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Knowledge check */}
            {quiz.length > 0 && (
              <div className="mt-6 p-5 sm:p-7 rounded-xl bg-gray-900 border border-gray-800">
                <h3 className="font-bold text-lg mb-5">
                  Knowledge check
                </h3>

                <div className="space-y-6">
                  {quiz.map((question, questionIndex) => {
                    const answer = selectedAnswers[activeLesson];
                    const hasAnswered = answer !== undefined;
                    const isCorrect =
                      hasAnswered && answer === question.correctAnswer;

                    return (
                      <div key={questionIndex}>
                        <p className="font-semibold text-sm mb-4">
                          {questionIndex + 1}. {question.question}
                        </p>

                        <div className="space-y-2">
                          {(question.options || []).map((option, optionIndex) => (
                            <button
                              key={optionIndex}
                              onClick={() => chooseAnswer(optionIndex)}
                              className={`block w-full text-left text-sm p-3 rounded-lg border transition ${
                                hasAnswered && answer === optionIndex
                                  ? isCorrect
                                    ? 'border-emerald-500 bg-emerald-500/10'
                                    : 'border-red-500 bg-red-500/10'
                                  : 'border-gray-700 hover:border-brand-400'
                              }`}
                            >
                              {String.fromCharCode(65 + optionIndex)}. {option}
                            </button>
                          ))}
                        </div>

                        {hasAnswered && (
                          <div className={`mt-3 text-sm ${
                            isCorrect ? 'text-emerald-400' : 'text-red-400'
                          }`}>
                            <p>
                              {isCorrect
                                ? 'Correct answer!'
                                : 'Not quite. Try reviewing the lesson material.'}
                            </p>

                            {question.explanation && (
                              <p className="text-gray-400 mt-2">
                                {question.explanation}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Lesson navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 mt-8">
              <button
                onClick={() => selectLesson(activeLesson - 1)}
                disabled={activeLesson === 0}
                className="flex items-center gap-2 px-4 py-3 rounded-xl border border-gray-700 disabled:opacity-40"
              >
                <ArrowLeft size={16} /> Previous
              </button>

              <button
  onClick={markComplete}
  disabled={
    !currentLesson ||
    !enrollment ||
    isEnrollmentLoading ||
    isSavingProgress ||
    isCurrentLessonCompleted
  }
  className="flex items-center gap-2 px-5 py-3 rounded-xl bg-brand-600 hover:bg-brand-500 disabled:opacity-50 font-bold"
>
  <CheckCircle size={17} />
  {isSavingProgress
    ? 'Saving...'
    : isCurrentLessonCompleted
      ? 'Completed'
      : 'Mark complete'}
</button>

              <button
                onClick={() => selectLesson(activeLesson + 1)}
                disabled={activeLesson >= lessons.length - 1}
                className="flex items-center gap-2 px-4 py-3 rounded-xl border border-gray-700 disabled:opacity-40"
              >
                Next <ArrowRight size={16} />
              </button>
            </div>
          </div>
          {progressError && (
  <p className="mt-3 text-sm text-red-400">
    {progressError}
  </p>
)}
        </main>

        {/* Course sidebar */}
        {showSidebar && (
          <aside className="w-full lg:w-96 border-t lg:border-t-0 lg:border-l border-gray-800 bg-gray-900/60">
            <div className="p-5 border-b border-gray-800">
              <h2 className="font-extrabold">Course content</h2>

              <p className="text-xs text-gray-400 mt-1">
                {modules.length} sections · {lessons.length} lessons
              </p>

              <div className="mt-4 flex items-center justify-between text-xs">
                <span className="text-gray-400">Your progress</span>
                <span className="font-bold text-brand-300">
                  {progress}%
                </span>
              </div>

              <div className="h-1.5 rounded-full bg-gray-800 mt-2 overflow-hidden">
                <div
                  className="h-full bg-brand-500"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>

            <div className="max-h-[70vh] overflow-y-auto">
              {modules.map((module, moduleIndex) => {
                const moduleLessons = lessons.filter(
                  (lesson) => lesson.moduleIndex === moduleIndex
                );

                return (
                  <section
                    key={moduleIndex}
                    className="border-b border-gray-800"
                  >
                    <button
                      onClick={() => toggleModule(moduleIndex)}
                      className="w-full flex items-center justify-between gap-3 p-4 text-left hover:bg-gray-800/60"
                    >
                      <div>
                        <p className="font-bold text-sm">
                          {module.title}
                        </p>

                        <p className="text-xs text-gray-400 mt-1">
                          {moduleLessons.length} lessons
                        </p>
                      </div>

                      <ChevronDown
                        size={17}
                        className={`transition-transform ${
                          expandedModules.includes(moduleIndex)
                            ? 'rotate-180'
                            : ''
                        }`}
                      />
                    </button>

                    {expandedModules.includes(moduleIndex) && (
                      <div className="pb-2">
                        {moduleLessons.map((lesson) => {
                          const lessonIndex = lessons.indexOf(lesson);
                          const isActive = activeLesson === lessonIndex;
                          const isDone =
                            completedLessons.includes(lesson.lessonId);

                          return (
                            <button
                              key={`${moduleIndex}-${lesson.topicIndex}`}
                              onClick={() => selectLesson(lessonIndex)}
                              className={`w-full flex items-start gap-3 px-4 py-3 text-left ${
                                isActive
                                  ? 'bg-brand-500/15 border-l-2 border-brand-400'
                                  : 'hover:bg-gray-800/50'
                              }`}
                            >
                              <span className="mt-0.5">
                                {isDone ? (
                                  <CheckCircle
                                    size={16}
                                    className="text-emerald-400"
                                  />
                                ) : (
                                  <Play
                                    size={15}
                                    className={
                                      isActive
                                        ? 'text-brand-300'
                                        : 'text-gray-500'
                                    }
                                  />
                                )}
                              </span>

                              <span className="flex-1 text-xs leading-5">
                                {lesson.title}
                              </span>

                              <span className="text-[10px] text-gray-500 flex items-center gap-1">
                                <Clock size={11} />
                                {lesson.duration}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

