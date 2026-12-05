"""Invoke approved OpenMontage tools without modifying upstream source files."""
import dataclasses
import importlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

def probe(path):
    result = subprocess.run(['ffprobe', '-v', 'error', '-show_format', '-show_streams', '-of', 'json', str(path)], capture_output=True, text=True, encoding='utf-8', check=True)
    data = json.loads(result.stdout)
    video = next((s for s in data['streams'] if s.get('codec_type') == 'video'), None)
    if not video:
        raise ValueError('文件不含视频流')
    return {'duration': float(data['format'].get('duration', 0)), 'width': video['width'], 'height': video['height'], 'size': int(data['format'].get('size', 0)), 'hasAudio': any(s.get('codec_type') == 'audio' for s in data['streams'])}

def main():
    request = json.load(sys.stdin)
    if request.get('ffmpegDir'):
        os.environ['PATH'] = request['ffmpegDir'] + os.pathsep + os.environ.get('PATH', '')
    sys.path.insert(0, request['root'])
    spec = request['spec']
    action = spec['action']
    print('STEP:校验素材', flush=True)
    media = probe(spec['source'])
    if action == 'probe':
        return media
    output = Path(spec['output'])
    output.parent.mkdir(parents=True, exist_ok=True)
    common = {'input_path': spec['source'], 'output_path': str(output), 'codec': spec['codec'], 'crf': spec['crf'], 'preset': spec['preset']}
    if action == 'analyze':
        module, name = 'tools.analysis.video_analyzer', 'VideoAnalyzer'
        inputs = {'source': spec['source'], 'analysis_depth': spec['depth'], 'max_keyframes': spec['maxKeyframes'], 'output_dir': str(output)}
    elif action == 'trim':
        if not 0 <= spec['start'] < spec['end'] <= media['duration'] + 0.01:
            raise ValueError('裁剪时间超出视频时长')
        module, name = 'tools.video.video_trimmer', 'VideoTrimmer'
        inputs = dict(common, operation='cut', start_seconds=spec['start'], end_seconds=spec['end'])
    elif action == 'stitch':
        for path in spec['clips']:
            probe(path)
        module, name = 'tools.video.video_stitch', 'VideoStitch'
        inputs = dict(common, operation='stitch', clips=spec['clips'], transition='cut', auto_normalize=True, target_resolution=f"{media['width']}x{media['height']}", target_fps=30)
    elif action == 'reframe':
        module, name = 'tools.video.auto_reframe', 'AutoReframe'
        inputs = dict(common, target_aspect=spec['aspect'])
    elif action == 'silence':
        if not media['hasAudio']:
            raise ValueError('视频不含音轨，无法检测静音')
        module, name = 'tools.video.silence_cutter', 'SilenceCutter'
        inputs = dict(common, mode='remove', silence_threshold_db=spec['threshold'])
    elif action in ('encode', 'burn_subtitles', 'compose'):
        module, name = 'tools.video.video_compose', 'VideoCompose'
        inputs = dict(common, operation=action)
        if spec.get('subtitle'):
            inputs['subtitle_path'] = spec['subtitle']
        if action == 'compose':
            cuts = []
            for segment in spec['segments']:
                info = probe(segment['source'])
                if not 0 <= segment['start'] < segment['end'] <= info['duration'] + 0.01:
                    raise ValueError('合成片段时间超出视频时长')
                cuts.append({'source': segment['source'], 'in_seconds': segment['start'], 'out_seconds': segment['end']})
            width, height = spec['size'] or [media['width'], media['height']]
            inputs['edit_decisions'] = {'cuts': cuts, 'metadata': {'compose_target': {'width': width, 'height': height, 'fit': 'pad'}}}
    else:
        raise ValueError('不支持的操作')
    print('STEP:' + ('分析中' if action == 'analyze' else '处理视频'), flush=True)
    tool = getattr(importlib.import_module(module), name)()
    # Upstream exposes execute(), not the run() shown in the early proposal.
    result = tool.execute(inputs)
    if not result.success:
        raise RuntimeError(result.error or 'OpenMontage 工具失败')
    if action == 'analyze':
        brief = output / 'video_analysis_brief.json'
        if not brief.is_file():
            raise RuntimeError('分析未生成报告')
        return {'outputId': output.name, 'steps': json.loads(brief.read_text(encoding='utf-8')).get('_analysis_meta', {})}
    if not output.is_file():
        returned = (result.data or {}).get('output')
        if returned and Path(returned).resolve() == Path(spec['source']).resolve():
            shutil.copy2(returned, output)
        else:
            raise RuntimeError('工具没有生成指定输出文件')
    print('STEP:校验产物', flush=True)
    return {'media': probe(output), 'output': str(output)}

try:
    print('RESULT:' + json.dumps({'ok': True, **main()}, ensure_ascii=False), flush=True)
except Exception as error:
    print('RESULT:' + json.dumps({'ok': False, 'error': str(error)}, ensure_ascii=False), flush=True)
    sys.exit(1)
