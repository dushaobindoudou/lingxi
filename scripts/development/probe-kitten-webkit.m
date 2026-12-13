// macOS only. Tests the local wardrobe prototype in stock WKWebView, outside Tauri.
// clang -fobjc-arc -framework Cocoa -framework WebKit scripts/development/probe-kitten-webkit.m -o /tmp/probe-kitten
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
        WKWebView *web = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 480, 360)];
        BOOL bridge = argc == 2 && strcmp(argv[1], "--bridge") == 0;
        NSURL *url = [NSURL URLWithString:bridge
            ? @"http://127.0.0.1:1420/app-harness.html?style=kitten&still=1&scale=1&bg=transparent"
            : @"http://127.0.0.1:8917/?cat=lingxi&pose=full&paused=1"];
        // A detached view has document.hidden=true and the desktop renderer
        // intentionally stops requesting frames there.
        NSPanel *panel = nil;
        if (bridge) {
            panel = [[NSPanel alloc] initWithContentRect:web.frame styleMask:NSWindowStyleMaskNonactivatingPanel
                         backing:NSBackingStoreBuffered defer:NO];
            panel.contentView = web;
            panel.ignoresMouseEvents = YES;
            panel.hasShadow = NO;
            panel.opaque = NO;
            panel.backgroundColor = NSColor.clearColor;
            [web setValue:@NO forKey:@"drawsBackground"];
            [panel orderFrontRegardless];
        }
        [web loadRequest:[NSURLRequest requestWithURL:url]];
        // Wait for the prototype's own error or a submitted frame. Merely exposing
        // navigator.gpu doesn't guarantee an adapter, a device or valid shaders.
        NSString *check = @""
          "const el = document.getElementById('error');"
          "const cat = window.__catToy;"
          "if (!el || (el.hidden && !cat?.ready)) return null;"
          "let failure = el.hidden ? '' : el.textContent;"
          "if (!failure) {"
          "  try { await cat.frames(1); } catch (e) { failure = String(e); }"
          "}"
          "return { secure: isSecureContext, webgpu: !!navigator.gpu,"
          " webgl2: !!document.createElement('canvas').getContext('webgl2'),"
          " ready: !!cat?.ready, error: failure, errors: cat?.errors ?? [] };";
        if (bridge) check = @""
          "const r = window.__lingxi?.renderer, log = document.querySelector('#log')?.innerText;"
          "if (!r || r.activeStyle !== 'kitten') {"
          "  if (log?.includes('error') || log?.includes('false')) throw Error(log);"
          "  return null;"
          "}"
          "const canvas = document.querySelector('canvas[data-render-style=kitten]');"
          "const head = r.headScreenPoint();"
          "if(!window.start) {"
          "  window.start = performance.now();"
          "  window.first = r.describeCapabilities().frames;"
          "  window.dispatchEvent(new MouseEvent('mousemove', {clientX:head.x, clientY:head.y}));"
          "}"
          "const info = r.describeCapabilities();"
          "const elapsed = performance.now() - window.start;"
          "if(elapsed < 2500) return null;"
          "const mask = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;"
          "let partial=0; for(let i=3;i<mask.length;i+=4) if(mask[i]>0 && mask[i]<255)partial++;"
          "const hit = r.hitTest(head), clear = !r.hitTest({x:0,y:0}) && mask[3]===0;"
          "const frames = info.frames - window.first;"
          "return {webgpu:!!navigator.gpu, ready:hit && clear && partial>0 && frames>0 && info.contact==='head',"
          " hit, clear, partial, frames, elapsed, contact:info.contact, errors:[]};";
        __block BOOL pending = NO;
        NSDate *start = [NSDate date];
        [NSTimer scheduledTimerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *timer) {
            if (-start.timeIntervalSinceNow > (bridge ? 115 : 60)) {
                fprintf(stderr, "Timed out. Check the prototype at %s and its load log.\n",
                        url.absoluteString.UTF8String);
                exit(2);
            }
            if (pending) return;
            pending = YES;
            [web callAsyncJavaScript:check arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld
                   completionHandler:^(id result, NSError *error) {
                pending = NO;
                if (error) {
                    fprintf(stderr, "%s\n", error.description.UTF8String);
                    exit(2);
                }
                if (![result isKindOfClass:NSDictionary.class]) return;
                NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
                puts([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding].UTF8String);
                BOOL ok = [result[@"ready"] boolValue] && ![result[@"error"] length] && ![result[@"errors"] count];
                exit(ok ? 0 : 1);
            }];
        }];
        [NSApp run];
    }
    return 2;
}
