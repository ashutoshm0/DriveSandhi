import { useEffect, useRef } from 'react';

interface RecaptchaWidgetProps {
  siteKey: string;
  onChange: (token: string | null) => void;
  resetSignal?: number;
}

declare global {
  interface Window {
    grecaptcha?: {
      ready: (cb: () => void) => void;
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string;
          callback: (token: string) => void;
          'expired-callback': () => void;
        }
      ) => number;
      reset: (widgetId?: number) => void;
    };
  }
}

export function RecaptchaWidget({ siteKey, onChange, resetSignal }: RecaptchaWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!siteKey) return;

    const renderWidget = () => {
      if (!containerRef.current || !window.grecaptcha || widgetIdRef.current !== null) return;
      window.grecaptcha.ready(() => {
        if (!containerRef.current || widgetIdRef.current !== null) return;
        widgetIdRef.current = window.grecaptcha!.render(containerRef.current, {
          sitekey: siteKey,
          callback: (token) => onChangeRef.current(token),
          'expired-callback': () => onChangeRef.current(null),
        });
      });
    };

    const existing = document.querySelector<HTMLScriptElement>('script[data-ds-recaptcha="true"]');
    if (existing) {
      if (window.grecaptcha) {
        renderWidget();
      } else {
        existing.addEventListener('load', renderWidget, { once: true });
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://www.google.com/recaptcha/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.dataset.dsRecaptcha = 'true';
    script.addEventListener('load', renderWidget, { once: true });
    document.head.appendChild(script);
  }, [siteKey]);

  useEffect(() => {
    if (resetSignal && widgetIdRef.current !== null && window.grecaptcha) {
      window.grecaptcha.reset(widgetIdRef.current);
      onChangeRef.current(null);
    }
  }, [resetSignal]);

  return <div ref={containerRef} className="my-1 flex justify-center" />;
}
