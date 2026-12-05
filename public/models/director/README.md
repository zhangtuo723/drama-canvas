# 幕间基础人台 · Drama Mannequin

`drama-mannequin.glb` 是导演台和姿态控制编辑器共用的分节人台。每段外壳随对应骨骼刚性转动，肩、肘、髋、膝和踝由独立的深色关节件连接。在导演台调整演员颜色时，深色关节保留本身的颜色。

形体、骨架和材质均由项目中的 Python 生成器创建。在仓库根目录运行以下命令可以重新生成模型和步态校准数据。

```bash
python scripts/generate-director-mannequin.py
node web/director/lib/actor-gait-calibrate.mjs
```

已有场景继续使用 `director-rig-v1` 作为演员模型 ID。
